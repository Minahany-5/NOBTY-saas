import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { csvEscape } from "@/lib/format";
import { loadFinanceOverview, rangeFromKeys } from "@/lib/finance";

export const dynamic = "force-dynamic";

/**
 * Financial CSV. Uses the same loader as the finance screen, so a manager who
 * downloads the file gets the numbers they were just looking at.
 *
 * `view=ledger` exports every entry (voided rows included, marked), `view=bills`
 * exports one row per bill with expected/received/outstanding.
 */
export async function GET(request: Request) {
  const ctx = await requireAuthContext("/dashboard/finance");
  const url = new URL(request.url);

  const dayKey = (value: string | null): string | null =>
    value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: ctx.business.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());

  const fromKey = dayKey(url.searchParams.get("from")) ?? today;
  const toKey = dayKey(url.searchParams.get("to")) ?? today;
  const view = url.searchParams.get("view") === "bills" ? "bills" : "ledger";

  // Staff exports are limited to their own branch, exactly like the screen.
  const requestedBranch = url.searchParams.get("branch");
  let branchId: string | null = ctx.membership.role === "staff" ? ctx.membership.branchId : requestedBranch || null;
  if (branchId) {
    const [branch] = await db
      .select({ id: branches.id })
      .from(branches)
      .where(eq(branches.id, branchId))
      .orderBy(asc(branches.name))
      .limit(1);
    // A branch id from another tenant resolves to nothing: fall back to the whole
    // business rather than leaking whether that id exists.
    if (!branch) branchId = null;
  }

  const overview = await loadFinanceOverview({
    businessId: ctx.business.id,
    timezone: ctx.business.timezone,
    range: rangeFromKeys(fromKey, toKey, ctx.business.timezone),
    branchId,
    fromKey,
    toKey,
  });

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: ctx.business.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const stamp = (date: Date) => {
    const parts = formatter.formatToParts(date);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
  };

  const lines: string[] = [];
  if (view === "ledger") {
    lines.push(
      ["recorded_at", "kind", "method", "amount", "expected_amount", "status", "customer", "staff", "branch", "service", "note", "recorded_by", "currency"]
        .map(csvEscape)
        .join(","),
    );
    for (const entry of overview.entries) {
      lines.push(
        [
          stamp(entry.recordedAt),
          entry.kind,
          entry.method,
          entry.amount.toFixed(2),
          entry.expectedAmount === null ? "" : entry.expectedAmount.toFixed(2),
          entry.status,
          entry.customerName ?? "",
          entry.staffName ?? "",
          entry.branchName ?? "",
          entry.serviceName ?? "",
          entry.note ?? "",
          entry.recordedByName ?? "",
          ctx.business.currency,
        ]
          .map(csvEscape)
          .join(","),
      );
    }
  } else {
    lines.push(
      ["bill_type", "customer", "service", "staff", "branch", "quoted", "discounts", "surcharges", "expected", "received", "refunded", "outstanding", "settled", "currency"]
        .map(csvEscape)
        .join(","),
    );
    for (const bill of overview.bills) {
      lines.push(
        [
          bill.billKind ?? "",
          bill.customerName ?? "",
          bill.serviceName ?? "",
          bill.staffName ?? "",
          bill.branchName ?? "",
          bill.quoted.toFixed(2),
          bill.discounts.toFixed(2),
          bill.surcharges.toFixed(2),
          bill.expected.toFixed(2),
          bill.received.toFixed(2),
          bill.refunded.toFixed(2),
          bill.due.toFixed(2),
          bill.settled ? "yes" : "no",
          ctx.business.currency,
        ]
          .map(csvEscape)
          .join(","),
      );
    }
    // A totals row, so the file can be checked against the screen without a spreadsheet.
    const s = overview.summary;
    lines.push(
      [
        "TOTAL",
        "",
        "",
        "",
        "",
        s.quoted.toFixed(2),
        s.discounts.toFixed(2),
        s.surcharges.toFixed(2),
        s.expected.toFixed(2),
        s.collected.toFixed(2),
        s.refunded.toFixed(2),
        s.outstanding.toFixed(2),
        "",
        ctx.business.currency,
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  const filename = `nobty-finance-${view}-${fromKey}_${toKey}.csv`;
  return new NextResponse(`\uFEFF${lines.join("\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
