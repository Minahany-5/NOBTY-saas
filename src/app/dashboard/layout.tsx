import { requireAuthContext } from "@/lib/tenant";
import { resolveLocale, resolveTheme } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { DashboardShell, type NavItem } from "@/components/dashboard-shell";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { queueEntries } from "@/db/schema";
import { getSessionUser } from "@/lib/session";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const ctx = await requireAuthContext("/dashboard");
  const locale = await resolveLocale(ctx.business.locale === "ar" ? "ar" : "en");
  const theme = await resolveTheme();
  const t = translator(locale);

  let waiting = 0;
  try {
    const [row] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(queueEntries)
      .where(
        and(
          eq(queueEntries.businessId, ctx.business.id),
          inArray(queueEntries.status, ["waiting", "called"]),
        ),
      );
    waiting = Number(row?.count ?? 0);
  } catch {
    waiting = 0;
  }

  const items: NavItem[] = [
    { href: "/dashboard", label: t("nav.overview"), icon: "dashboard" },
    { href: "/dashboard/appointments", label: t("nav.appointments"), icon: "calendar" },
    { href: "/dashboard/queue", label: t("nav.queueLive"), icon: "queue", badge: waiting || undefined },
    { href: "/dashboard/finance", label: t("nav.finance"), icon: "wallet" },
    { href: "/dashboard/customers", label: t("nav.customers"), icon: "users" },
    { href: "/dashboard/catalog", label: t("nav.catalog"), icon: "catalog" },
    { href: "/dashboard/branches", label: t("nav.branches"), icon: "branches" },
    { href: "/dashboard/analytics", label: t("nav.analytics"), icon: "analytics" },
  ];

  const footerItems: NavItem[] = [
    { href: "/dashboard/billing", label: t("nav.billing"), icon: "billing" },
    { href: "/dashboard/notifications", label: t("nav.notifications"), icon: "bell" },
    { href: "/dashboard/settings", label: t("nav.settings"), icon: "settings" },
  ];

  const user = await getSessionUser();
  const roleLabel =
    ctx.membership.role === "owner"
      ? locale === "ar"
        ? "مالك"
        : "Owner"
      : ctx.membership.role === "manager"
        ? locale === "ar"
          ? "مدير"
          : "Manager"
        : locale === "ar"
          ? "موظف"
          : "Staff";

  return (
    <DashboardShell
      items={items}
      footerItems={footerItems}
      businessName={ctx.business.name}
      planName={ctx.plan?.name ?? (locale === "ar" ? "مجانية" : "Free")}
      userName={user?.name ?? ""}
      roleLabel={roleLabel}
      publicHref={`/b/${ctx.business.slug}`}
      locale={locale}
      theme={theme}
      isAdmin={user?.role === "super_admin"}
    >
      {children}
    </DashboardShell>
  );
}
