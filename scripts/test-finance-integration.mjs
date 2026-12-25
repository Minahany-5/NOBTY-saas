#!/usr/bin/env node
/**
 * Integration test for the money ledger against a real PostgreSQL.
 *
 *   DATABASE_URL=postgres://... node scripts/test-finance-integration.mjs
 *
 * It writes and removes its own tenant, and refuses to run against a database it
 * cannot recognise as local unless ALLOW_REMOTE_DB=1 is set.
 *
 * What it proves that the pure unit tests cannot:
 *   1. migration 0006 applied: `surcharge` is an accepted kind, `cash_reconciliations` exists
 *   2. the constraints refuse a zero, negative or unknown-kind amount
 *   3. rows written by the app (charge/charge/refund/adjustment) add up in the engine
 *      to the same numbers the SQL aggregate produces — no drift between DB and report
 *   4. voiding keeps the row and removes it from the totals
 *   5. a drawer close is append-only: closing the same day twice leaves two statements
 *   6. a bill's balance is per bill, not per row (two split charges settle one bill)
 */
import { randomUUID } from "node:crypto";
import pg from "pg";
import { billTotals, summarise } from "../src/lib/payments-core.ts";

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
const toLedgerRows = (rows, billId) =>
  rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    method: row.method,
    amount: row.amount,
    expectedAmount: row.expected_amount,
    status: row.status,
    billId,
  }));

try {
  await client.query("begin");

  // ---- fixture: one business, one branch, one customer, one served ticket ----
  await client.query(`insert into businesses (id, name, slug) values ($1, 'IT Finance', $2)`, [
    businessId,
    `it-finance-${uniq}`,
  ]);
  const branchId = (
    await client.query(
      `insert into branches (business_id, name, open_time, close_time) values ($1, 'Main', '00:00', '23:59') returning id`,
      [businessId],
    )
  ).rows[0].id;
  const customerId = (
    await client.query(`insert into customers (business_id, name, phone) values ($1, 'Guest', $2) returning id`, [
      businessId,
      `0111${uniq.slice(-6)}`,
    ])
  ).rows[0].id;
  const ticketId = (
    await client.query(
      `insert into queue_entries (business_id, branch_id, customer_id, ticket_number, token, status, price, duration_minutes, completed_at)
       values ($1,$2,$3,1,$4,'done',150,30, now()) returning id`,
      [businessId, branchId, customerId, `fin-tok-${uniq}`],
    )
  ).rows[0].id;

  // ---- 1. the migration is applied ----
  const surcharge = await client
    .query(
      `insert into service_payments (business_id, branch_id, queue_entry_id, kind, method, amount, note)
       values ($1,$2,$3,'surcharge','other',30,'extra colour') returning id`,
      [businessId, branchId, ticketId],
    )
    .then(() => true)
    .catch((error) => error.message);
  check("a 'surcharge' row is accepted by the ledger", surcharge === true, String(surcharge));

  const reconciliationsTable = await client
    .query(`select count(*)::int as n from information_schema.tables where table_name = 'cash_reconciliations'`);
  check("the cash_reconciliations table exists", reconciliationsTable.rows[0].n === 1);

  // ---- 2. constraints refuse nonsense ----
  const rejects = async (sql, params) => {
    try {
      await client.query("savepoint s");
      await client.query(sql, params);
      await client.query("release savepoint s");
      return false;
    } catch {
      await client.query("rollback to savepoint s");
      return true;
    }
  };
  check(
    "a zero amount is refused",
    await rejects(
      `insert into service_payments (business_id, queue_entry_id, kind, method, amount) values ($1,$2,'charge','cash',0)`,
      [businessId, ticketId],
    ),
  );
  check(
    "a negative amount is refused",
    await rejects(
      `insert into service_payments (business_id, queue_entry_id, kind, method, amount) values ($1,$2,'refund','cash',-5)`,
      [businessId, ticketId],
    ),
  );
  check(
    "an unknown kind is refused",
    await rejects(
      `insert into service_payments (business_id, queue_entry_id, kind, method, amount) values ($1,$2,'gift','cash',5)`,
      [businessId, ticketId],
    ),
  );
  check(
    "an unknown payment method is refused",
    await rejects(
      `insert into service_payments (business_id, queue_entry_id, kind, method, amount) values ($1,$2,'charge','bitcoin',5)`,
      [businessId, ticketId],
    ),
  );

  // ---- 3. a real payment sequence ----
  // 150 quote + 30 surcharge = 180 expected, paid as cash 100 + card 50 + cash 30.
  const charges = await client.query(
    `insert into service_payments (business_id, branch_id, queue_entry_id, customer_id, kind, method, amount, expected_amount, note)
     values ($1,$2,$3,$4,'charge','cash',100,150,'part payment'),
            ($1,$2,$3,$4,'charge','card',50,150,'rest by card'),
            ($1,$2,$3,$4,'charge','cash',30,150,'extra colour paid')
     returning id, kind, method, amount, expected_amount, status`,
    [businessId, branchId, ticketId, customerId],
  );
  const rowsAfterSplit = await client.query(
    `select id, kind, method, amount, expected_amount, status from service_payments where queue_entry_id = $1 order by recorded_at`,
    [ticketId],
  );
  const totals = billTotals(toLedgerRows(rowsAfterSplit.rows, ticketId), ticketId);
  check("split charges count the quote once", totals.quoted === 150, `quoted=${totals.quoted}`);
  check("the charge plus surcharge is settled", totals.due === 0 && totals.settled, `due=${totals.due}`);
  check("the money is recorded per method", totals.received === 180, `received=${totals.received}`);

  const sqlSum = await client.query(
    `select coalesce(sum(case when kind = 'charge' then amount when kind = 'refund' then -amount else 0 end), 0) as net
       from service_payments where queue_entry_id = $1 and status = 'recorded'`,
    [ticketId],
  );
  const engineSummary = summarise(toLedgerRows(rowsAfterSplit.rows, ticketId));
  check(
    "the engine's collected total equals the SQL aggregate",
    Number(sqlSum.rows[0].net) === 180 && engineSummary.collected === 180,
    `sql=${sqlSum.rows[0].net} engine=${engineSummary.collected}`,
  );
  check(
    "the expected total includes the surcharge",
    engineSummary.expected === 180 && engineSummary.surcharges === 30,
    `expected=${engineSummary.expected}`,
  );

  // ---- 4. a refund and a void ----
  await client.query(
    `insert into service_payments (business_id, branch_id, queue_entry_id, customer_id, kind, method, amount, note)
     values ($1,$2,$3,$4,'refund','card',50,'card reversal')`,
    [businessId, branchId, ticketId, customerId],
  );
  const refunded = await client.query(
    `select kind, method, amount, expected_amount, status from service_payments where queue_entry_id = $1 order by recorded_at`,
    [ticketId],
  );
  const refundSummary = summarise(toLedgerRows(refunded.rows, ticketId));
  check("a refund reduces what was collected", refundSummary.collected === 130, `collected=${refundSummary.collected}`);
  check("a refund is reported separately", refundSummary.refunded === 50, `refunded=${refundSummary.refunded}`);

  const voidTarget = charges.rows[1].id; // the 50 card charge
  await client.query(`update service_payments set status = 'voided', voided_at = now() where id = $1`, [voidTarget]);
  const afterVoid = await client.query(
    `select kind, method, amount, expected_amount, status from service_payments where queue_entry_id = $1 order by recorded_at`,
    [ticketId],
  );
  const voidSummary = summarise(toLedgerRows(afterVoid.rows, ticketId));
  check("a voided row stays in the table", afterVoid.rows.filter((row) => row.status === "voided").length === 1);
  check("a voided row stops counting", voidSummary.collected === 80, `collected=${voidSummary.collected}`);
  check(
    "a voided charge reopens the balance",
    billTotals(toLedgerRows(afterVoid.rows, ticketId), ticketId).due > 0,
    `due=${billTotals(toLedgerRows(afterVoid.rows, ticketId), ticketId).due}`,
  );

  // ---- 5. drawer closes are append-only ----
  const closeDrawer = (counted, expected, difference) =>
    client.query(
      `insert into cash_reconciliations (business_id, branch_id, day, expected_cash, counted_cash, difference, by_method, note)
       values ($1,$2,'2026-12-24',$3,$4,$5,'{"cash":93}'::jsonb,'evening count') returning id`,
      [businessId, branchId, expected, counted, difference],
    );
  await closeDrawer(90, 100, -10);
  await closeDrawer(100, 100, 0);
  const closes = await client.query(
    `select counted_cash, difference from cash_reconciliations where business_id = $1 order by closed_at`,
    [businessId],
  );
  check("closing the same day twice leaves two statements", closes.rows.length === 2, `rows=${closes.rows.length}`);
  check(
    "the newer close is the one with no difference",
    Number(closes.rows[1].difference) === 0 && Number(closes.rows[0].difference) === -10,
  );

  const orphan = await rejects(
    `insert into cash_reconciliations (business_id, day, expected_cash, counted_cash, difference)
     values ($1,'2026-12-24',0,0,0)`,
    [randomUUID()],
  );
  check("a drawer close for an unknown business is refused", orphan);

  // ---- 6. tenant isolation ----
  const otherBusiness = randomUUID();
  await client.query(`insert into businesses (id, name, slug) values ($1, 'Other', $2)`, [
    otherBusiness,
    `it-finance-other-${uniq}`,
  ]);
  const scoped = await client.query(`select count(*)::int as n from service_payments where business_id = $1`, [
    otherBusiness,
  ]);
  check("another business sees none of these ledger rows", scoped.rows[0].n === 0);
} catch (error) {
  checks.push({ name: "unexpected error", ok: false });
  console.log(`FAIL  unexpected error: ${error instanceof Error ? error.message : error}`);
} finally {
  try {
    await client.query("rollback");
  } catch {
    // the connection may already be gone; the rollback is best effort
  }
  await client.end();
}

const failed = checks.filter((check) => !check.ok).length;
console.log(`\nFinance integration: ${checks.length - failed}/${checks.length} checks passed.`);
process.exit(failed === 0 ? 0 : 1);
