import { Download } from "lucide-react";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { monthStats } from "@/lib/metrics";
import { formatMoney, formatNumber } from "@/lib/format";
import { Card, Kpi, PageHeader, SectionHeader, StatRow } from "@/components/ui";
import { AnalyticsChat } from "@/components/analytics-chat";

export const metadata = { title: "Analytics" };

export default async function AnalyticsPage() {
  const ctx = await requireAuthContext("/dashboard/analytics");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const stats = await monthStats(ctx.business);

  const completion = stats.bookingsMonth > 0 ? Math.round((stats.completed / stats.bookingsMonth) * 100) : 0;
  const cancelledRate =
    stats.bookingsMonth > 0 ? Math.round(((stats.cancelled + stats.noShow) / stats.bookingsMonth) * 100) : 0;
  const maxDay = Math.max(1, ...stats.byDay.map((row) => row.count));

  return (
    <div>
      <PageHeader
        title={t("analytics.title")}
        subtitle={t("analytics.subtitle")}
        actions={
          <a className="btn btn-secondary" href="/api/export/appointments" download>
            <Download size={15} />
            {t("common.export")}
          </a>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Kpi
          label={t("analytics.revenue")}
          value={formatMoney(stats.revenueMonth, ctx.business.currency, locale)}
          hint={
            stats.revenueFromLedger
              ? t("analytics.ledgerHint", {
                  expected: formatMoney(stats.expectedMonth, ctx.business.currency, locale),
                  owed: formatMoney(stats.outstandingMonth, ctx.business.currency, locale),
                })
              : stats.walkIns > 0
                ? `${stats.completed} ${locale === "ar" ? "موعد" : "appointments"} + ${stats.walkIns} ${
                    locale === "ar" ? "بدون حجز" : "walk-ins"
                  }`
                : `${stats.completed} ${locale === "ar" ? "موعد مكتمل" : "completed"}`
          }
        />
        <Kpi label={t("analytics.bookings")} value={formatNumber(stats.bookingsMonth, locale)} hint={`${stats.utilisationToday}% ${t("dashboard.kpi.utilisation")}`} />
        <Kpi label={t("analytics.completion")} value={`${completion}%`} hint={`${cancelledRate}% ${locale === "ar" ? "إلغاء وعدم حضور" : "cancel/no-show"}`} />
        <Kpi label={t("analytics.newCustomers")} value={formatNumber(stats.newCustomers, locale)} hint={`${stats.totalCustomers} ${locale === "ar" ? "إجمالًا" : "total"}`} />
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader title={t("analytics.byDay")} />
          {stats.byDay.length === 0 ? (
            <p className="py-8 text-center text-sm muted">{t("analytics.noData")}</p>
          ) : (
            <div className="flex h-40 items-end gap-1.5" dir="ltr">
              {stats.byDay.map((row) => (
                <div key={row.day} className="group flex min-w-0 flex-1 flex-col items-center gap-1">
                  <div
                    className="w-full rounded-t"
                    style={{
                      height: `${Math.max(4, (row.count / maxDay) * 100)}%`,
                      background: "var(--brand)",
                      opacity: 0.85,
                    }}
                    title={`${row.day}: ${row.count}`}
                  />
                  <span className="text-[9px] muted">{row.day.slice(8)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader title={t("analytics.topServices")} />
          {stats.topServices.length === 0 ? (
            <p className="py-8 text-center text-sm muted">{t("analytics.noData")}</p>
          ) : (
            <div>
              {stats.topServices.map((row) => (
                <StatRow
                  key={row.name}
                  label={row.name}
                  value={`${row.count} · ${formatMoney(row.revenue, ctx.business.currency, locale)}`}
                />
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader title={t("analytics.topStaff")} />
          {stats.topStaff.length === 0 ? (
            <p className="py-8 text-center text-sm muted">{t("analytics.noData")}</p>
          ) : (
            <div>
              {stats.topStaff.map((row) => (
                <StatRow key={row.name} label={row.name} value={`${row.count}`} />
              ))}
            </div>
          )}
        </Card>

        <Card>
          <SectionHeader title={t("analytics.askAi")} />
          <AnalyticsChat locale={locale} />
        </Card>
      </div>
    </div>
  );
}
