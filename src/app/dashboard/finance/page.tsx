import Link from "next/link";
import { Download } from "lucide-react";
import { asc, eq } from "drizzle-orm";
import { db } from "@/db";
import { branches } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDate, formatMoney, formatTime } from "@/lib/format";
import { dateKey } from "@/lib/time";
import { isPeriod, periodKeys, type Period } from "@/lib/finance-core";
import { loadFinanceOverview, loadLedger, rangeFromKeys, toLedgerRow, type BillView } from "@/lib/finance";
import { summarise } from "@/lib/payments-core";
import { Alert, Card, EmptyState, Kpi, PageHeader, SectionHeader, StatRow } from "@/components/ui";
import { AdjustmentForm, DrawerForm, PaymentForm, VoidEntryForm } from "@/components/finance-forms";

export const metadata = { title: "Money" };
export const dynamic = "force-dynamic";

type Search = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined): string | null => {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
};


export default async function FinancePage({ searchParams }: { searchParams: Promise<Search> }) {
  const ctx = await requireAuthContext("/dashboard/finance");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const money = (value: number) => formatMoney(value, ctx.business.currency, locale);
  const sp = await searchParams;

  const todayKey = dateKey(new Date(), ctx.business.timezone);
  const requested: Period = isPeriod(one(sp.period)) ? (one(sp.period) as Period) : "today";
  const period: Period = requested === "custom" ? "custom" : requested;
  const keys =
    periodKeys(period, todayKey, one(sp.from), one(sp.to)) ?? { fromKey: todayKey, toKey: todayKey };

  const canManage = ctx.membership.role !== "staff";
  const branchList = await db
    .select({ id: branches.id, name: branches.name })
    .from(branches)
    .where(eq(branches.businessId, ctx.business.id))
    .orderBy(asc(branches.name));

  const requestedBranch = one(sp.branch);
  const branchId = ctx.membership.role === "staff" ? ctx.membership.branchId : requestedBranch || null;
  const range = rangeFromKeys(keys.fromKey, keys.toKey, ctx.business.timezone);

  const overview = await loadFinanceOverview({
    businessId: ctx.business.id,
    timezone: ctx.business.timezone,
    range,
    branchId,
    fromKey: keys.fromKey,
    toKey: keys.toKey,
  });

  // The drawer is a single day, so it is counted from that day's rows only — the
  // period above may span a month.
  const dayRange = rangeFromKeys(keys.toKey, keys.toKey, ctx.business.timezone);
  const dayEntries = await loadLedger({
    businessId: ctx.business.id,
    range: dayRange,
    branchId,
    limit: 2000,
  });
  const daySummary = summarise(dayEntries.map(toLedgerRow));
  const expectedCash = daySummary.byMethod.cash ?? 0;

  const entriesByBill = new Map<string, typeof overview.entries>();
  for (const entry of overview.entries) {
    if (!entry.billId) continue;
    const bucket = entriesByBill.get(entry.billId);
    if (bucket) bucket.push(entry);
    else entriesByBill.set(entry.billId, [entry]);
  }

  const openBills = overview.bills.filter((bill) => bill.due > 0);
  const settledBills = overview.bills.filter((bill) => bill.due <= 0);

  const queryFor = (next: Partial<Record<string, string>>) => {
    const params = new URLSearchParams();
    const merged = {
      period,
      from: keys.fromKey,
      to: keys.toKey,
      ...(branchId ? { branch: branchId } : {}),
      ...next,
    };
    for (const [key, value] of Object.entries(merged)) if (value) params.set(key, String(value));
    return `/dashboard/finance?${params.toString()}`;
  };

  const exportHref = (view: "ledger" | "bills") => {
    const params = new URLSearchParams({ view, from: keys.fromKey, to: keys.toKey });
    if (branchId) params.set("branch", branchId);
    return `/api/export/finance?${params.toString()}`;
  };

  const billRow = (bill: BillView) => {
    const rows = bill.billId ? entriesByBill.get(bill.billId) ?? [] : [];
    const when = bill.visitedAt
      ? `${formatDate(bill.visitedAt, ctx.business.timezone, locale)} · ${formatTime(bill.visitedAt, ctx.business.timezone, locale)}`
      : "—";
    return (
      <div key={`${bill.billKind ?? "bill"}-${bill.billId ?? bill.customerName}`} className="border-b border-[var(--border)] py-2 last:border-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-sm font-medium">{bill.customerName ?? "—"}</div>
            <div className="text-xs muted">
              {[bill.serviceName, bill.staffName, bill.branchName].filter(Boolean).join(" · ")}
              {bill.visitedAt ? ` · ${t("finance.bill.visit", { when })}` : ""}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span>
              <span className="muted">{t("finance.bill.expected")} </span>
              <span className="font-medium">{money(bill.expected)}</span>
            </span>
            <span>
              <span className="muted">{t("finance.bill.received")} </span>
              <span className="font-medium">{money(bill.received)}</span>
            </span>
            <span className={`badge ${bill.due > 0 ? "badge-amber" : "badge-green"}`}>
              {bill.due > 0
                ? `${t("finance.bill.due")} ${money(bill.due)}`
                : bill.overpaid > 0
                  ? `${t("finance.bill.overpaid")} ${money(bill.overpaid)}`
                  : t("finance.collect.settled")}
            </span>
          </div>
        </div>

        <details className="mt-1">
          <summary className="cursor-pointer text-xs" style={{ color: "var(--brand)" }}>
            {bill.rows > 0 ? t("finance.bill.rows", { count: bill.rows }) : t("finance.bill.noRows")}
          </summary>
          <div className="mt-2 grid gap-3">
            {rows.length > 0 ? (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr>
                      <th>{t("common.status")}</th>
                      <th>{t("finance.field.method")}</th>
                      <th>{t("finance.field.amount")}</th>
                      <th>{t("finance.field.note")}</th>
                      <th>{t("finance.field.reason")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.id} className={row.status === "voided" ? "opacity-60" : ""}>
                        <td>
                          <span className={`badge ${row.status === "voided" ? "badge-red" : row.kind === "refund" ? "badge-amber" : ""}`}>
                            {row.status === "voided" ? t("finance.status.voided") : t(`finance.kind.${row.kind}` as never)}
                          </span>
                        </td>
                        <td>{t(`finance.method.${row.method}` as never)}</td>
                        <td className="font-medium">{money(row.amount)}</td>
                        <td className="text-xs muted">{row.note ?? "—"}</td>
                        <td>
                          {canManage && row.status !== "voided" ? (
                            <VoidEntryForm entryId={row.id} locale={locale} />
                          ) : (
                            <span className="text-xs muted">{row.recordedByName ?? "—"}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}

            {bill.billId && bill.billKind ? (
              <>
                {bill.due > 0 ? (
                  <PaymentForm billId={bill.billId} billKind={bill.billKind} due={bill.due} locale={locale} />
                ) : null}
                {canManage ? (
                  <div className="grid gap-2 lg:grid-cols-3">
                    <div>
                      <div className="text-xs font-semibold">{t("finance.action.addDiscount")}</div>
                      <AdjustmentForm billId={bill.billId} billKind={bill.billKind} kind="adjustment" max={bill.expected} locale={locale} />
                    </div>
                    <div>
                      <div className="text-xs font-semibold">{t("finance.action.addSurcharge")}</div>
                      <AdjustmentForm billId={bill.billId} billKind={bill.billKind} kind="surcharge" max={0} locale={locale} />
                    </div>
                    <div>
                      <div className="text-xs font-semibold">{t("finance.action.refund")}</div>
                      <AdjustmentForm billId={bill.billId} billKind={bill.billKind} kind="refund" max={bill.received} locale={locale} />
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}
          </div>
        </details>
      </div>
    );
  };

  return (
    <div>
      <PageHeader
        title={t("finance.title")}
        subtitle={t("finance.subtitle")}
        actions={
          <>
            <a className="btn btn-secondary" href={exportHref("ledger")} download>
              <Download size={15} /> {t("finance.export.ledger")}
            </a>
            <a className="btn btn-secondary" href={exportHref("bills")} download>
              <Download size={15} /> {t("finance.export.bills")}
            </a>
          </>
        }
      />

      <Card className="mb-4">
        <div className="flex flex-wrap items-center gap-2">
          {(["today", "week", "month"] as const).map((option) => (
            <Link
              key={option}
              href={queryFor({ period: option })}
              className={`btn btn-sm ${period === option ? "btn-primary" : "btn-ghost"}`}
            >
              {t(`finance.period.${option}` as never)}
            </Link>
          ))}
          <form action="/dashboard/finance" method="get" className="flex flex-wrap items-end gap-2">
            <input type="hidden" name="period" value="custom" />
            {branchId ? <input type="hidden" name="branch" value={branchId} /> : null}
            <label className="field">
              <span className="label">{t("finance.period.from")}</span>
              <input type="date" name="from" defaultValue={keys.fromKey} className="input" />
            </label>
            <label className="field">
              <span className="label">{t("finance.period.to")}</span>
              <input type="date" name="to" defaultValue={keys.toKey} className="input" />
            </label>
            <button className="btn btn-secondary btn-sm" type="submit">
              {t("finance.period.apply")}
            </button>
          </form>
          {branchList.length > 1 && ctx.membership.role !== "staff" ? (
            <form action="/dashboard/finance" method="get" className="ms-auto flex items-end gap-2">
              <input type="hidden" name="period" value="custom" />
              <input type="hidden" name="from" value={keys.fromKey} />
              <input type="hidden" name="to" value={keys.toKey} />
              <label className="field">
                <span className="label">{t("common.filter")}</span>
                <select name="branch" defaultValue={branchId ?? ""} className="select">
                  <option value="">{t("finance.branch.all")}</option>
                  {branchList.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-secondary btn-sm" type="submit">
                {t("finance.period.apply")}
              </button>
            </form>
          ) : null}
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={t("finance.kpi.expected")}
          value={money(overview.summary.expected)}
          hint={t("finance.kpi.hint.expected")}
        />
        <Kpi
          label={t("finance.kpi.collected")}
          value={money(overview.summary.collected)}
          hint={t("finance.kpi.hint.collected")}
        />
        <Kpi
          label={t("finance.kpi.outstanding")}
          value={money(overview.summary.outstanding)}
          hint={t("finance.kpi.hint.outstanding", { count: openBills.length })}
        />
        <Kpi
          label={t("finance.kpi.refunded")}
          value={money(overview.summary.refunded + overview.summary.discounts)}
          hint={t("finance.kpi.hint.refunded", {
            refunded: money(overview.summary.refunded),
            discounts: money(overview.summary.discounts),
          })}
        />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <SectionHeader title={t("finance.collect.title")} subtitle={t("finance.collect.subtitle")} />
          {overview.bills.length === 0 ? (
            <EmptyState title={t("finance.collect.empty")} />
          ) : (
            <div>
              {openBills.length > 0 ? (
                <div className="mb-2 text-xs font-semibold" style={{ color: "var(--brand)" }}>
                  {t("finance.collect.open", { count: openBills.length })}
                </div>
              ) : null}
              {openBills.map(billRow)}
              {settledBills.length > 0 ? (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs muted">
                    {t("finance.collect.settled")} · {settledBills.length}
                  </summary>
                  {settledBills.map(billRow)}
                </details>
              ) : null}
            </div>
          )}
        </Card>

        <div className="grid gap-4">
          <Card>
            <SectionHeader title={t("finance.drawer.title")} subtitle={t("finance.drawer.subtitle")} />
            <StatRow label={t("finance.drawer.expectedCash")} value={money(expectedCash)} />
            {canManage ? (
              <DrawerForm
                branchId={branchId ?? branchList[0]?.id ?? ""}
                day={keys.toKey}
                expectedCash={expectedCash}
                locale={locale}
              />
            ) : (
              <Alert>{t("finance.errors.forbidden")}</Alert>
            )}
          </Card>

          <Card>
            <SectionHeader title={t("finance.byMethod.title")} />
            {Object.keys(overview.summary.byMethod).length === 0 ? (
              <p className="py-4 text-center text-xs muted">{t("finance.by.empty")}</p>
            ) : (
              Object.entries(overview.summary.byMethod).map(([method, total]) => (
                <StatRow key={method} label={t(`finance.method.${method}` as never)} value={money(total)} />
              ))
            )}
          </Card>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader title={t("finance.entries.title")} subtitle={t("finance.entries.subtitle")} />
          {overview.entries.length === 0 ? (
            <EmptyState title={t("finance.entries.empty")} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("finance.field.note")}</th>
                    <th>{t("finance.kind.charge")}</th>
                    <th>{t("finance.field.amount")}</th>
                    <th>{t("finance.field.reason")}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.entries.slice(0, 60).map((entry) => (
                    <tr key={entry.id} className={entry.status === "voided" ? "opacity-60" : ""}>
                      <td className="text-xs">
                        <div className="font-medium">{formatTime(entry.recordedAt, ctx.business.timezone, locale)}</div>
                        <div className="muted">{entry.customerName ?? entry.recordedByName ?? "—"}</div>
                      </td>
                      <td className="text-xs">
                        <span className={`badge ${entry.status === "voided" ? "badge-red" : ""}`}>
                          {entry.status === "voided" ? t("finance.status.voided") : t(`finance.kind.${entry.kind}` as never)}
                        </span>
                        <div className="muted">{t(`finance.method.${entry.method}` as never)}</div>
                      </td>
                      <td className="font-medium">{money(entry.amount)}</td>
                      <td>
                        {canManage && entry.status !== "voided" ? (
                          <VoidEntryForm entryId={entry.id} locale={locale} />
                        ) : (
                          <span className="text-xs muted">{entry.note ?? "—"}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader title={t("finance.drawer.history")} />
          {overview.reconciliations.length === 0 ? (
            <EmptyState title={t("finance.drawer.noHistory")} />
          ) : (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>{t("common.today")}</th>
                    <th>{t("finance.branch.all")}</th>
                    <th>{t("finance.drawer.expectedCash")}</th>
                    <th>{t("finance.field.countedCash")}</th>
                    <th>{t("finance.drawer.difference")}</th>
                  </tr>
                </thead>
                <tbody>
                  {overview.reconciliations.map((row) => (
                    <tr key={row.id}>
                      <td className="text-xs">
                        <div className="font-medium">{row.day}</div>
                        <div className="muted">{t("finance.recon.closed", { when: formatTime(row.closedAt, ctx.business.timezone, locale) })}</div>
                        {row.note ? <div className="muted">{row.note}</div> : null}
                      </td>
                      <td className="text-xs">{row.branchName ?? "—"}</td>
                      <td className="text-xs">{money(row.expectedCash)}</td>
                      <td className="text-xs">{money(row.countedCash)}</td>
                      <td>
                        <span className={`badge ${row.difference === 0 ? "badge-green" : "badge-amber"}`}>{money(row.difference)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <Card>
          <SectionHeader title={t("finance.byBranch.title")} />
          {overview.byBranch.length === 0 ? (
            <p className="py-4 text-center text-xs muted">{t("finance.by.empty")}</p>
          ) : (
            overview.byBranch.map((row) => (
              <StatRow
                key={row.name}
                label={row.name}
                value={`${money(row.summary.collected)} · ${money(row.summary.outstanding)}`}
              />
            ))
          )}
        </Card>
        <Card>
          <SectionHeader title={t("finance.byEmployee.title")} />
          {overview.byStaff.length === 0 ? (
            <p className="py-4 text-center text-xs muted">{t("finance.by.empty")}</p>
          ) : (
            overview.byStaff.map((row) => (
              <StatRow key={row.name} label={row.name} value={`${money(row.summary.collected)} · ${row.summary.rows}`} />
            ))
          )}
        </Card>
        <Card>
          <SectionHeader title={t("finance.days.title")} />
          {overview.byDay.length === 0 ? (
            <p className="py-4 text-center text-xs muted">{t("finance.by.empty")}</p>
          ) : (
            overview.byDay.slice(0, 10).map((row) => (
              <StatRow key={row.day} label={row.day} value={`${money(row.collected)} · ${money(row.expected)}`} />
            ))
          )}
        </Card>
      </div>
    </div>
  );
}
