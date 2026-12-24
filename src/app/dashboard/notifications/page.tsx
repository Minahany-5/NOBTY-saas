import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { customers, notifications } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatDateTime } from "@/lib/format";
import { Card, EmptyState, PageHeader, SectionHeader, StatusBadge } from "@/components/ui";
import { SubmitButton } from "@/components/ui-client";
import { retryAllFailedAction, retryNotificationAction } from "@/actions/notifications";
import { integrationStatus } from "@/lib/env";

export const metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const ctx = await requireAuthContext("/dashboard/notifications");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const integrations = integrationStatus();

  const rows = await db
    .select({
      id: notifications.id,
      channel: notifications.channel,
      template: notifications.template,
      to: notifications.toAddress,
      status: notifications.status,
      attempts: notifications.attempts,
      lastError: notifications.lastError,
      createdAt: notifications.createdAt,
      customerName: customers.name,
    })
    .from(notifications)
    .leftJoin(customers, eq(customers.id, notifications.customerId))
    .where(eq(notifications.businessId, ctx.business.id))
    .orderBy(desc(notifications.createdAt))
    .limit(50);

  return (
    <div>
      <PageHeader title={t("notifications.title")} subtitle={t("notifications.subtitle")} />

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <Card>
          <SectionHeader title="Email" />
          <p className="text-sm">
            {integrations.email.configured ? (
              <span className="badge badge-green">{locale === "ar" ? "مفعّل" : "Configured"}</span>
            ) : (
              <span className="badge badge-amber">{locale === "ar" ? "غير مفعّل" : "Not configured"}</span>
            )}
          </p>
          <p className="mt-2 text-xs muted">{integrations.email.from}</p>
        </Card>
        <Card>
          <SectionHeader title="WhatsApp" />
          <p className="text-sm">
            {integrations.whatsapp.configured ? (
              <span className="badge badge-green">{locale === "ar" ? "مفعّل" : "Configured"}</span>
            ) : (
              <span className="badge badge-amber">{locale === "ar" ? "غير مفعّل" : "Not configured"}</span>
            )}
          </p>
          <p className="mt-2 text-xs muted">
            {locale === "ar"
              ? "يتم تسجيل الرسائل كـ«تم التجاوز» حتى يتم إضافة مفاتيح المزود."
              : "Messages are stored as “skipped” until provider keys are added."}
          </p>
        </Card>
      </div>

      <Card padded={false}>
        <div className="flex items-center justify-between gap-2 p-4">
          <SectionHeader title={t("notifications.subtitle")} />
          <form action={retryAllFailedAction}>
            <SubmitButton className="btn btn-secondary btn-sm" pendingLabel="…">
              {locale === "ar" ? "إعادة كل الفاشل" : "Retry all failed"}
            </SubmitButton>
          </form>
        </div>
        {rows.length === 0 ? (
          <EmptyState title={t("notifications.empty")} />
        ) : (
          <div className="table-wrap rounded-t-none border-0 border-t">
            <table className="table">
              <thead>
                <tr>
                  <th>{t("common.date")}</th>
                  <th>{t("notifications.channel")}</th>
                  <th>{t("notifications.template")}</th>
                  <th>{t("common.customer")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("notifications.attempts")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap text-xs muted">
                      {formatDateTime(row.createdAt, ctx.business.timezone, locale)}
                    </td>
                    <td>
                      <span className="badge">{row.channel}</span>
                    </td>
                    <td className="text-xs">{row.template}</td>
                    <td className="text-xs">
                      {row.customerName ?? row.to}
                      <div className="muted" dir="ltr">
                        {row.to}
                      </div>
                    </td>
                    <td>
                      <StatusBadge status={row.status} label={t(`notifications.${row.status}` as "notifications.sent")} />
                      {row.lastError ? (
                        <div className="mt-0.5 max-w-48 truncate text-[10px] text-red-600 dark:text-red-400" title={row.lastError}>
                          {row.lastError}
                        </div>
                      ) : null}
                    </td>
                    <td className="tabular-nums">{row.attempts}</td>
                    <td className="text-end">
                      {row.status === "failed" || row.status === "skipped" ? (
                        <form action={retryNotificationAction}>
                          <input type="hidden" name="id" value={row.id} />
                          <SubmitButton className="btn btn-ghost btn-sm">{t("notifications.retry")}</SubmitButton>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
