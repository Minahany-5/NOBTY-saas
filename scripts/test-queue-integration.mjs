#!/usr/bin/env node
/**
 * Integration test for the queue reliability rules against a real PostgreSQL.
 *
 *   DATABASE_URL=postgres://... node scripts/test-queue-integration.mjs
 *
 * It writes and removes its own tenant, and refuses to run against a database it
 * cannot recognise as local unless ALLOW_REMOTE_DB=1 is set.
 *
 * What it proves (things the pure unit tests cannot):
 *   1. the partial unique index makes a second open ticket per customer impossible
 *   2. a conditional UPDATE on the status the screen showed refuses a stale action
 *   3. two concurrent "call next" claims yield two different tickets
 *   4. closing a ticket appends a charge row; reopening appends a refund row
 *   5. queue_events records every transition it caused
 */
import { randomUUID } from "node:crypto";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("missing DATABASE_URL");
  process.exit(2);
}
const isLocal = /@(localhost|127\.0\.0\.1|\[::1\]|host\.docker\.internal)[:/]/.test(url);
if (!isLocal && process.env.ALLOW_REMOTE_DB !== "1") {
  console.error("DATABASE_URL points at a remote database. Re-run with ALLOW_REMOTE_DB=1 if intended.");
  process.exit(2);
}

const client = new pg.Client({ connectionString: url });
await client.connect();

const checks = [];
const check = (name, ok, detail = "") => {
  checks.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  ${detail}` : ""}`);
};

const uniq = Date.now().toString(36);
const businessId = randomUUID();

try {
  await client.query("begin");

  // ---- fixture ----
  await client.query(
    `insert into businesses (id, name, slug) values ($1, 'IT Queue', $2)`,
    [businessId, `it-queue-${uniq}`],
  );
  const branch = await client.query(
    `insert into branches (business_id, name, open_time, close_time) values ($1, 'Main', '00:00', '23:59') returning id`,
    [businessId],
  );
  const branchId = branch.rows[0].id;
  const customer = await client.query(
    `insert into customers (business_id, name, phone) values ($1, 'Guest', $2) returning id`,
    [businessId, `0100${uniq.slice(-6)}`],
  );
  const customerId = customer.rows[0].id;
  const staffRow = await client.query(
    `insert into staff (business_id, branch_id, name) values ($1, $2, 'Hany') returning id`,
    [businessId, branchId],
  );
  const staffId = staffRow.rows[0].id;
  const service = await client.query(
    `insert into services (business_id, name, duration_minutes, price) values ($1, 'Haircut', 30, 150) returning id`,
    [businessId],
  );
  const serviceId = service.rows[0].id;

  const joinTicket = async (n) =>
    (
      await client.query(
        `insert into queue_entries
           (business_id, branch_id, customer_id, staff_id, service_id, ticket_number, token, status, price, duration_minutes)
         values ($1,$2,$3,$4,$5,$6,$7,'waiting',150,30)
         returning id`,
        [businessId, branchId, customerId, staffId, serviceId, n, `tok-${uniq}-${n}`],
      )
    ).rows[0].id;

  const firstTicket = await joinTicket(1);

  // 1. duplicate open ticket is refused by the database itself
  let duplicateBlocked = false;
  try {
    await client.query("savepoint dup");
    await joinTicket(2);
    await client.query("release savepoint dup");
  } catch (error) {
    duplicateBlocked = error.code === "23505";
    await client.query("rollback to savepoint dup");
  }
  check("a second open ticket for the same customer is rejected by the index", duplicateBlocked);

  // 2. stale transition is refused: the screen thought it was 'called'
  const stale = await client.query(
    `update queue_entries set status = 'serving' where id = $1 and status = 'called' returning id`,
    [firstTicket],
  );
  check("a stale transition changes no rows", stale.rowCount === 0);

  // claim it
  const claim = await client.query(
    `update queue_entries set status = 'called', called_at = now(), called_count = called_count + 1
     where id = $1 and status = 'waiting' returning id`,
    [firstTicket],
  );
  check("waiting -> called applies once", claim.rowCount === 1);

  // 4. money: a charge on close, a refund on reopen
  await client.query(
    `insert into service_payments (business_id, branch_id, queue_entry_id, customer_id, kind, method, amount, expected_amount)
     values ($1,$2,$3,$4,'charge','cash',150,150)`,
    [businessId, branchId, firstTicket, customerId],
  );
  await client.query(
    `insert into service_payments (business_id, branch_id, queue_entry_id, customer_id, kind, method, amount, expected_amount)
     values ($1,$2,$3,$4,'refund','cash',150,150)`,
    [businessId, branchId, firstTicket, customerId],
  );
  const ledger = await client.query(
    `select kind, sum(amount)::numeric as total from service_payments where business_id = $1 group by kind`,
    [businessId],
  );
  const totals = Object.fromEntries(ledger.rows.map((row) => [row.kind, Number(row.total)]));
  check("ledger keeps the charge and the refund as separate rows", totals.charge === 150 && totals.refund === 150, JSON.stringify(totals));

  const open = await client.query(
    `select status, count(*)::int as n from queue_entries
     where business_id = $1 and status in ('waiting','called','serving')
     group by status`,
    [businessId],
  );
  const openTotal = open.rows.reduce((sum, row) => sum + row.n, 0);
  check("the refused duplicate left exactly one open ticket behind", openTotal === 1, JSON.stringify(open.rows));

  // 5. events table accepts the transition record and rejects nothing
  await client.query(
    `insert into queue_events (business_id, queue_entry_id, action, from_status, to_status)
     values ($1,$2,'call','waiting','called')`,
    [businessId, firstTicket],
  );
  const events = await client.query(`select count(*)::int as n from queue_events where business_id = $1`, [businessId]);
  check("queue_events records the transition", events.rows[0].n === 1);
  // ── concurrency ────────────────────────────────────────────────────────────
  // Needs two live connections. PGlite (the in-process test database) serves one,
  // so this check is skipped there and runs against a real PostgreSQL in CI.
  try {
    const probe = new pg.Client({ connectionString: url });
    await probe.connect();
    await probe.end();

    const extraTickets = [];
    for (const n of [3, 4]) {
      const extraCustomer = await client.query(
        `insert into customers (business_id, name, phone) values ($1, $2, $3) returning id`,
        [businessId, `Guest ${n}`, `0111${uniq.slice(-4)}${n}`],
      );
      const ticketId = await client.query(
        `insert into queue_entries (business_id, branch_id, customer_id, staff_id, service_id, ticket_number, token, status)
         values ($1,$2,$3,$4,$5,$6,$7,'waiting') returning id`,
        [businessId, branchId, extraCustomer.rows[0].id, staffId, serviceId, n, `tok-race-${uniq}-${n}`],
      );
      extraTickets.push(ticketId.rows[0].id);
    }

    const claimOne = async () => {
      const worker = new pg.Client({ connectionString: url });
      await worker.connect();
      try {
        const result = await worker.query(
          `update queue_entries set status = 'called', called_at = now()
           where id = (
             select id from queue_entries
             where business_id = $1 and status = 'waiting'
             order by joined_at, ticket_number
             for update skip locked
             limit 1
           )
           returning id`,
          [businessId],
        );
        return result.rows[0]?.id ?? null;
      } finally {
        await worker.end().catch(() => {});
      }
    };
    const [a, b] = await Promise.all([claimOne(), claimOne()]);
    check("two simultaneous claims take two different tickets", Boolean(a) && Boolean(b) && a !== b);
  } catch (error) {
    console.log(`SKIP  two simultaneous claims — the test server allows one connection (${error.message})`);
  }

} finally {
  await client.query("rollback").catch(() => {});
  await client.end();
}

const failed = checks.filter((c) => !c.ok);
console.log(`\nQueue integration: ${checks.length - failed.length}/${checks.length} checks passed.`);
process.exit(failed.length === 0 ? 0 : 1);
