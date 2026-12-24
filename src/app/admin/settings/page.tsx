import { db } from "@/db";
import { platformSettings } from "@/db/schema";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { integrationStatus } from "@/lib/env";
import { Card, PageHeader, SectionHeader, StatusBadge } from "@/components/ui";
import { PlatformSettingsForm } from "@/components/crud-forms";
import { SubmitButton } from "@/components/ui-client";
import { grantSuperAdminAction } from "@/actions/admin";

export const metadata = { title: "Platform settings" };

export default async function AdminSettingsPage() {
  const admin = await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const t = translator(locale);
  const integrations = integrationStatus();

  const rows = await db.select().from(platformSettings);
  const get = (key: string) => rows.find((row) => row.key === key)?.value as Record<string, unknown> | undefined;

  const paymentInstructions = (get("payment_instructions")?.text as string | undefined) ?? "";
  const supportEmail = (get("support_email")?.text as string | undefined) ?? "";
  const signupEnabled = Boolean(get("signup_enabled")?.enabled ?? true);

  const integrationRows = [
    { label: "Database", ok: integrations.database.configured, note: "DATABASE_URL" },
    { label: `Email (${integrations.email.transport})`, ok: integrations.email.configured, note: integrations.email.from },
    { label: "WhatsApp Cloud", ok: integrations.whatsapp.configured, note: integrations.whatsapp.displayNumber ?? "WHATSAPP_*" },
    { label: "AI provider", ok: integrations.ai.configured, note: `${integrations.ai.provider}${integrations.ai.model ? ` · ${integrations.ai.model}` : ""}` },
    { label: "Cron secret", ok: integrations.cron.configured, note: `scheduler: ${integrations.cron.scheduler ? "on" : "off"}` },
  ];

  return (
    <div>
      <PageHeader title={t("admin.settings")} subtitle={`${admin.email}`} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <SectionHeader title={t("admin.settings")} />
          <PlatformSettingsForm
            locale={locale}
            paymentInstructions={paymentInstructions}
            supportEmail={supportEmail}
            signupEnabled={signupEnabled}
          />
        </Card>

        <div className="grid content-start gap-4">
          <Card>
            <SectionHeader title={t("admin.integrations")} subtitle="Environment variable presence only — values are never rendered." />
            <ul className="divide-y divide-[var(--border)]">
              {integrationRows.map((row) => (
                <li key={row.label} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-medium">{row.label}</div>
                    <div className="truncate text-xs muted">{row.note}</div>
                  </div>
                  <StatusBadge status={row.ok ? "active" : "pending"} label={row.ok ? "Configured" : "Missing"} />
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <SectionHeader title={locale === "ar" ? "منح صلاحية مشرف" : "Grant super admin"} />
            <form action={grantSuperAdminAction} className="flex gap-2">
              <input name="email" type="email" required placeholder="operator@example.com" className="input" />
              <SubmitButton className="btn btn-secondary">{t("common.save")}</SubmitButton>
            </form>
            <p className="mt-2 text-xs muted">
              {locale === "ar"
                ? "استخدم هذا فقط للفريق الذي تديره بنفسك."
                : "Only grant this to operators you trust with every tenant's billing."}
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
