"use server";

/**
 * Money actions.
 *
 * Every action here writes to the append-only ledger through `src/lib/finance.ts`;
 * none of them edits an amount in place. Staff may record money they took at the
 * desk; refunds, discounts, surcharges, voids and drawer closes need a manager.
 */
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { appointments, queueEntries } from "@/db/schema";
import { requireAuthContext, requireManager } from "@/lib/tenant";
import { closeDrawer, recordEntries, voidEntry, type BillKind } from "@/lib/finance";
import { isPaymentKind, isPaymentMethod, parseAmount } from "@/lib/finance-core";
import { dateKey } from "@/lib/time";

export type FinanceResult = { ok?: boolean; error?: string; message?: string };

const FINANCE_PATHS = ["/dashboard/finance", "/dashboard", "/dashboard/queue", "/dashboard/analytics"];

function revalidateFinance() {
  for (const path of FINANCE_PATHS) revalidatePath(path);
}

async function billBranch(businessId: string, billKind: BillKind, billId: string): Promise<string | null | undefined> {
  if (billKind === "queue") {
    const [row] = await db
      .select({ branchId: queueEntries.branchId })
      .from(queueEntries)
      .where(and(eq(queueEntries.id, billId), eq(queueEntries.businessId, businessId)))
      .limit(1);
    return row ? row.branchId : undefined;
  }
  const [row] = await db
    .select({ branchId: appointments.branchId })
    .from(appointments)
    .where(and(eq(appointments.id, billId), eq(appointments.businessId, businessId)))
    .limit(1);
  return row ? row.branchId : undefined;
}

/**
 * Records money against a bill. One row for a normal payment, two rows for a
 * split (cash + card), and a refund/discount/surcharge when that is what was
 * chosen. The method pair is validated as a split so the parts must add up.
 */
export async function recordPaymentAction(_prev: FinanceResult, formData: FormData): Promise<FinanceResult> {
  const kindRaw = String(formData.get("kind") ?? "charge");
  const managerOnly = kindRaw !== "charge";
  const ctx = managerOnly ? await requireManager("/dashboard/finance") : await requireAuthContext("/dashboard/finance");

  if (!isPaymentKind(kindRaw)) return { error: "kind" };
  const billId = String(formData.get("billId") ?? "");
  const billKindRaw = String(formData.get("billKind") ?? "queue");
  if (!billId) return { error: "bill" };
  if (billKindRaw !== "queue" && billKindRaw !== "appointment") return { error: "bill" };
  const billKind: BillKind = billKindRaw;

  const method = String(formData.get("method") ?? "cash");
  if (!isPaymentMethod(method)) return { error: "method" };
  const amountRaw = String(formData.get("amount") ?? "");
  const amount = parseAmount(amountRaw);
  if (amount === null) return { error: "amount" };

  const note = String(formData.get("note") ?? "").trim();

  // Branch scoping: staff can only touch the branch they belong to.
  const branchId = await billBranch(ctx.business.id, billKind, billId);
  if (branchId === undefined) return { error: "bill" };
  if (ctx.membership.role === "staff" && ctx.membership.branchId && branchId !== ctx.membership.branchId) {
    return { error: "forbidden" };
  }

  const entries: { kind: string; amount: string; method: string; note: string | null }[] = [
    { kind: kindRaw, amount: amount.toFixed(2), method, note: note || null },
  ];

  // Split payment: a second method with its own amount. Refunds can be split too
  // (cash back plus a card reversal), so the rule is shared.
  const method2 = String(formData.get("method2") ?? "");
  const amount2 = parseAmount(String(formData.get("amount2") ?? ""));
  if (method2 && amount2 !== null) {
    if (!isPaymentMethod(method2) || method2 === method) return { error: "method" };
    entries.push({ kind: kindRaw, amount: amount2.toFixed(2), method: method2, note: note || null });
  } else if (String(formData.get("amount2") ?? "").trim() !== "" && amount2 === null) {
    return { error: "amount" };
  }

  const result = await recordEntries({
    businessId: ctx.business.id,
    billKind,
    billId,
    entries,
    actorUserId: ctx.user.id,
  });

  if (!result.ok) return { error: result.issue };
  revalidateFinance();
  return {
    ok: true,
    message: entries.length > 1 ? "recorded_split" : result.kind === "charge" ? "recorded" : "recorded_adjustment",
  };
}

/** Voids a mistaken ledger row. The row stays, struck through, with a reason. */
export async function voidEntryAction(_prev: FinanceResult, formData: FormData): Promise<FinanceResult> {
  const ctx = await requireManager("/dashboard/finance");
  const entryId = String(formData.get("entryId") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!entryId) return { error: "missing" };
  if (reason.length < 3) return { error: "reason" };

  const result = await voidEntry({
    businessId: ctx.business.id,
    entryId,
    reason,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) return { error: result.issue };
  revalidateFinance();
  return { ok: true, message: "voided" };
}

/**
 * Closes the cash drawer for one branch and business day. Re-closing the same day
 * is allowed on purpose: it appends a newer statement instead of rewriting the old one.
 */
export async function closeDrawerAction(_prev: FinanceResult, formData: FormData): Promise<FinanceResult> {
  const ctx = await requireManager("/dashboard/finance");
  const countedCash = parseAmount(String(formData.get("countedCash") ?? ""));
  if (countedCash === null) return { error: "amount" };

  const dayRaw = String(formData.get("day") ?? "");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayRaw) ? dayRaw : dateKey(new Date(), ctx.business.timezone);

  const branchRaw = String(formData.get("branchId") ?? "");
  const branchId = ctx.membership.role === "staff" ? ctx.membership.branchId : branchRaw || ctx.membership.branchId || null;
  const note = String(formData.get("note") ?? "").trim();

  const result = await closeDrawer({
    businessId: ctx.business.id,
    timezone: ctx.business.timezone,
    branchId,
    day,
    countedCash,
    note: note || null,
    currency: ctx.business.currency,
    actorUserId: ctx.user.id,
  });
  if (!result.ok) return { error: result.issue };

  // `closeDrawer` already wrote `finance.drawer_closed` with the drawer numbers;
  // logging again here would duplicate the trail.
  revalidateFinance();
  return {
    ok: true,
    message: result.difference === 0 ? "drawer_balanced" : "drawer_difference",
  };
}
