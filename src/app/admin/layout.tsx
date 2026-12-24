import Link from "next/link";
import { Scissors, ShieldCheck } from "lucide-react";
import { requireSuperAdmin } from "@/lib/session";
import { resolveLocale, resolveTheme } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { LocaleSwitch, ThemeToggle } from "@/components/preferences";
import { SubmitButton } from "@/components/ui-client";
import { logoutAction } from "@/actions/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireSuperAdmin();
  const locale = await resolveLocale("en");
  const theme = await resolveTheme();
  const t = translator(locale);

  const nav = [
    { href: "/admin", label: t("admin.nav.dashboard") },
    { href: "/admin/businesses", label: t("admin.businesses") },
    { href: "/admin/payments", label: t("admin.payments") },
    { href: "/admin/plans", label: t("admin.plans") },
    { href: "/admin/settings", label: t("admin.settings") },
    { href: "/onboarding", label: t("admin.nav.business") },
  ];

  return (
    <div className="min-h-dvh">
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Link href="/admin" className="flex items-center gap-2 text-sm font-semibold">
            <span className="grid size-7 place-items-center rounded-lg text-[var(--brand-fg)]" style={{ background: "var(--brand)" }}>
              <Scissors size={14} />
            </span>
            NOBTY
            <span className="badge badge-brand">
              <ShieldCheck size={11} /> admin
            </span>
          </Link>
          <div className="ms-auto flex items-center gap-1">
            <span className="hidden text-xs muted sm:inline">{admin.email}</span>
            <LocaleSwitch current={locale} />
            <ThemeToggle current={theme} />
            <Link href="/dashboard" className="btn btn-ghost btn-sm">
              {t("nav.dashboard")}
            </Link>
            <form action={logoutAction}>
              <SubmitButton className="btn btn-ghost btn-sm" pendingLabel="…">
                {t("common.signOut")}
              </SubmitButton>
            </form>
          </div>
        </div>
        <nav className="mx-auto flex max-w-6xl gap-1 overflow-x-auto px-2 pb-2">
          {nav.map((item) => (
            <Link key={item.href} href={item.href} className="nav-link whitespace-nowrap">
              {item.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="mx-auto w-full max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
