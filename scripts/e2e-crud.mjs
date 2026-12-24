#!/usr/bin/env node
/**
 * End-to-end data test for the NOBTY schema.
 *
 * It creates two throw-away tenants, writes bookings for both, and then proves:
 *   1. a tenant can only read its own rows when every query is scoped by business_id
 *   2. the booking guard rejects a double booking for the same staff member
 *   3. two tenants can book the *same* clock time without colliding
 *   4. cascade delete removes a tenant's whole graph
 *
 * Everything it creates is removed before it exits.
 *
 *   node scripts/e2e-crud.mjs                    # local Postgres only
 *   ALLOW_REMOTE_DB=1 node scripts/e2e-crud.mjs  # explicit opt-in for a remote DB
 *
 * Exit code 0 = all checks passed.
 */
import { randomUUID } from "node:crypto";
import pg from "pg";

const require = (name) => {
  const value = process.env[name];
  if (!value) {
    console.error(`missing ${name}`);
    process.exit(2);
  }
  return value;
};

const url = require("DATABASE_URL");
const isLocal = /@(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)[:/]/.test(url);

if (!isLocal && process.env.ALLOW_REMOTE_DB !== "1") {
  console.error("DATABASE_URL points at a remote database.");
  console.error("This test writes and deletes rows. Re-run with ALLOW_REMOTE_DB=1 if that is really intended.");
  process.exit(2);
}

const client = new pg.Client({
  connectionString: url,
  ssl: /supabase|neon|render|amazonaws|azure/.test(url) ? { rejectUnauthorized: false } : undefined,
  connectionTimeoutMillis: 15_000,
});

const uniq = Date.now().toString(36);
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const one = async (sql, params) => (await client.query(sql, params)).rows[0];
const many = async (sql, params) => (await client.query(sql, params)).rows;

/** Insert a minimal but realistic tenant and return its ids. */
async function seedTenant(label) {
  const id = randomUUID();
  const slug = `e2e-${label}-${uniq}`;
  const start = "2031-05-04 09:00+02";

  const business = await one(
    `insert into businesses (id, name, slug, category, city, locale, timezone)
     values ($1, $2, $3, 'barbershop', 'Cairo', 'en', 'Africa/Cairo') returning id`,
    [id, `E2E ${label}`, slug],
  );
  const branch = await one(
    `insert into branches (business_id, name, timezone) values ($1, 'Main', 'Africa/Cairo') returning id`,
    [business.id],
  );
  const service = await one(
    `insert into services (business_id, name, duration_minutes, price) values ($1, 'Haircut', 30, 150) returning id`,
    [business.id],
  );
  const staff = await one(
    `insert into staff (business_id, branch_id, name) values ($1, $2, 'Barber') returning id`,
    [business.id, branch.id],
  );
  const customer = await one(
    `insert into customers (business_id, name, phone) values ($1, $2, $3) returning id`,
    [business.id, `Customer ${label}`, `+2010${uniq.slice(-8)}${label.charCodeAt(0)}`],
  );
  const appointment = await one(
    `insert into appointments
       (business_id, branch_id, staff_id, service_id, customer_id, starts_at, ends_at, status, source, price, manage_token)
     values ($1, $2, $3, $4, $5, $6::timestamptz, ($6::timestamptz + interval '30 minutes'), 'confirmed', 'online', 150, $7)
     returning id, manage_token`,
    [business.id, branch.id, staff.id, service.id, customer.id, start, `tok-${uniq}-${label}`],
  );

  return { businessId: business.id, branchId: branch.id, staffId: staff.id, serviceId: service.id, customerId: customer.id, slug, appointment };
}

async function main() {
  await client.connect();
  const version = await one("select version()");
  console.log(`connected: ${String(version.version).split(",")[0]}\n`);

  const a = await seedTenant("a");
  const b = await seedTenant("b");
  check("two tenants can be created", Boolean(a.businessId && b.businessId));

  // 1. tenant-scoped reads
  const onlyA = await many("select id from customers where business_id = $1", [a.businessId]);
  const onlyB = await many("select id from customers where business_id = $1", [b.businessId]);
  check(
    "tenant-scoped reads never leak rows across businesses",
    onlyA.length === 1 && onlyB.length === 1 && onlyA[0].id !== onlyB[0].id,
    `a=${onlyA.length} b=${onlyB.length}`,
  );

  // 2. double booking the same staff member must be rejected
  let blocked = false;
  let reason = "";
  try {
    await client.query("begin");
    await client.query(
      `insert into appointments (business_id, staff_id, service_id, customer_id, starts_at, ends_at, status, source, price, manage_token)
       values ($1, $2, $3, $4, '2031-05-04 09:15+02', '2031-05-04 09:45+02', 'confirmed', 'online', 150, $5)`,
      [a.businessId, a.staffId, a.serviceId, a.customerId, `dup-${uniq}`],
    );
    await client.query("rollback");
  } catch (error) {
    blocked = true;
    reason = error.code === "23P01" ? "exclusion constraint" : `${error.code}: ${error.message}`;
    await client.query("rollback").catch(() => {});
  }
  check("double booking the same staff member is rejected", blocked, reason);

  // 3. the same time slot is fine for a different tenant
  let sharedSlot = false;
  try {
    await client.query(
      `insert into appointments (business_id, staff_id, service_id, customer_id, starts_at, ends_at, status, source, price, manage_token)
       values ($1, $2, $3, $4, '2031-05-04 09:15+02', '2031-05-04 09:45+02', 'confirmed', 'online', 150, $5)`,
      [b.businessId, b.staffId, b.serviceId, b.customerId, `shared-${uniq}`],
    );
    sharedSlot = true;
  } catch (error) {
    reason = `${error.code}: ${error.message}`;
  }
  check("two tenants can use the same clock slot independently", sharedSlot, sharedSlot ? "" : reason);

  // 4. cancelled bookings free the slot
  await client.query("update appointments set status = 'cancelled' where id = $1", [a.appointment.id]);
  let freed = false;
  try {
    await client.query(
      `insert into appointments (business_id, staff_id, service_id, customer_id, starts_at, ends_at, status, source, price, manage_token)
       values ($1, $2, $3, $4, '2031-05-04 09:10+02', '2031-05-04 09:40+02', 'confirmed', 'walkin', 150, $5)`,
      [a.businessId, a.staffId, a.serviceId, a.customerId, `after-cancel-${uniq}`],
    );
    freed = true;
  } catch (error) {
    reason = `${error.code}: ${error.message}`;
  }
  check("a cancelled booking no longer blocks the slot", freed, freed ? "" : reason);

  // 5. cascade delete removes the tenant graph
  await client.query("delete from businesses where id = any($1::uuid[])", [[a.businessId, b.businessId]]);
  const leftover = await one(
    `select
       (select count(*) from customers where business_id = any($1::uuid[])) as customers,
       (select count(*) from appointments where business_id = any($1::uuid[])) as appointments,
       (select count(*) from staff where business_id = any($1::uuid[])) as staff`,
    [[a.businessId, b.businessId]],
  );
  check(
    "deleting a business cascades to its data",
    Number(leftover.customers) === 0 && Number(leftover.appointments) === 0 && Number(leftover.staff) === 0,
  );

  // public surfaces resolve tenants by slug, never by id
  const bySlug = await many("select id from businesses where slug = any($1::text[])", [[a.slug, b.slug]]);
  check("test tenants removed from the slug index", bySlug.length === 0);
}

const failed = [];
try {
  await main();
} catch (error) {
  failed.push(error);
  console.error(`\nERROR ${error.message}`);
} finally {
  await client.end().catch(() => {});
}

const bad = results.filter((r) => !r.ok);
console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
if (bad.length || failed.length) process.exit(1);
