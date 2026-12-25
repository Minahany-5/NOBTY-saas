"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  Wallet,
  BarChart3,
  Bell,
  CalendarDays,
  CreditCard,
  ExternalLink,
  LayoutDashboard,
  ListOrdered,
  Menu,
  Scissors,
  Settings,
  Shield,
  Store,
  Users,
  X,
} from "lucide-react";
import { logoutAction } from "@/actions/auth";
import { LocaleSwitch, ThemeToggle } from "./preferences";
import { SubmitButton } from "./ui-client";

export type NavItem = { href: string; label: string; icon: string; badge?: number };

const ICONS: Record<string, typeof LayoutDashboard> = {
  dashboard: LayoutDashboard,
  calendar: CalendarDays,
  queue: ListOrdered,
  users: Users,
  catalog: Scissors,
  branches: Store,
  analytics: BarChart3,
  billing: CreditCard,
  wallet: Wallet,
  bell: Bell,
  settings: Settings,
  shield: Shield,
};

function isActivePath(pathname: string, href: string): boolean {
  return href === "/dashboard" || href === "/admin" ? pathname === href : pathname.startsWith(href);
}

function NavList({ list, pathname }: { list: NavItem[]; pathname: string }) {
  return (
    <nav className="grid gap-0.5">
      {list.map((item) => {
        const Icon = ICONS[item.icon] ?? LayoutDashboard;
        const active = isActivePath(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            className="nav-link"
            aria-current={active ? "page" : undefined}
          >
            <Icon size={16} className="shrink-0" />
            <span className="truncate">{item.label}</span>
            {item.badge ? (
              <span
                className="ms-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold"
                style={{ background: "var(--brand)", color: "var(--brand-fg)" }}
              >
                {item.badge}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

function SidebarContent({
  items,
  footerItems,
  pathname,
  businessName,
  planName,
  publicHref,
  locale,
}: {
  items: NavItem[];
  footerItems: NavItem[];
  pathname: string;
  businessName: string;
  planName: string;
  publicHref: string;
  locale: "en" | "ar";
}) {
  return (
    <div className="flex h-full flex-col gap-4 p-3">
      <Link href="/dashboard" className="flex items-center gap-2 px-1 py-1.5 text-sm font-semibold">
        <span
          className="grid size-8 place-items-center rounded-lg text-[var(--brand-fg)]"
          style={{ background: "var(--brand)" }}
        >
          <Scissors size={16} />
        </span>
        <span className="truncate">{businessName}</span>
      </Link>

      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] uppercase tracking-wide muted">{planName}</span>
          <Link href="/dashboard/billing" className="text-[11px] font-semibold" style={{ color: "var(--brand)" }}>
            {locale === "ar" ? "ترقية" : "Upgrade"}
          </Link>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <NavList list={items} pathname={pathname} />
      </div>

      <div className="grid gap-1 border-t border-[var(--border)] pt-2">
        {footerItems.length > 0 ? <NavList list={footerItems} pathname={pathname} /> : null}
        <a href={publicHref} target="_blank" rel="noreferrer" className="nav-link">
          <ExternalLink size={16} />
          <span>{locale === "ar" ? "الصفحة العامة" : "Public page"}</span>
        </a>
        <form action={logoutAction}>
          <SubmitButton className="nav-link w-full justify-start" pendingLabel="…">
            {locale === "ar" ? "تسجيل الخروج" : "Sign out"}
          </SubmitButton>
        </form>
      </div>
    </div>
  );
}

export function DashboardShell({
  items,
  footerItems,
  children,
  businessName,
  planName,
  userName,
  roleLabel,
  publicHref,
  locale,
  theme,
  isAdmin,
}: {
  items: NavItem[];
  footerItems: NavItem[];
  children: ReactNode;
  businessName: string;
  planName: string;
  userName: string;
  roleLabel: string;
  publicHref: string;
  locale: "en" | "ar";
  theme: "light" | "dark";
  isAdmin: boolean;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [renderedPath, setRenderedPath] = useState(pathname);

  // Adjust state while rendering when the route changes (closes the drawer).
  if (pathname !== renderedPath) {
    setRenderedPath(pathname);
    setOpen(false);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const sidebar = (
    <SidebarContent
      items={items}
      footerItems={footerItems}
      pathname={pathname}
      businessName={businessName}
      planName={planName}
      publicHref={publicHref}
      locale={locale}
    />
  );

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-dvh border-e border-[var(--border)] bg-[var(--surface)] lg:block">
        {sidebar}
      </aside>

      {open ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button className="absolute inset-0 bg-black/45" aria-label="Close menu" onClick={() => setOpen(false)} />
          <div className="absolute inset-y-0 start-0 w-72 border-e border-[var(--border)] bg-[var(--surface)] shadow-xl">
            <div className="flex items-center justify-end p-2">
              <button className="btn btn-ghost btn-icon" onClick={() => setOpen(false)} aria-label="Close">
                <X size={18} />
              </button>
            </div>
            <div className="h-[calc(100dvh-52px)]">{sidebar}</div>
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_90%,transparent)] px-3 backdrop-blur">
          <button className="btn btn-ghost btn-icon lg:hidden" onClick={() => setOpen(true)} aria-label="Open menu">
            <Menu size={18} />
          </button>
          <div className="flex min-w-0 items-center gap-2 lg:hidden">
            <span className="truncate text-sm font-semibold">{businessName}</span>
          </div>

          <div className="ms-auto flex items-center gap-1">
            {isAdmin ? (
              <Link href="/admin" className="btn btn-ghost btn-sm" title="Platform admin">
                <Shield size={15} />
                <span className="hidden sm:inline">{locale === "ar" ? "إدارة المنصة" : "Admin"}</span>
              </Link>
            ) : null}
            <LocaleSwitch current={locale} />
            <ThemeToggle current={theme} />
            <div className="ms-1 flex items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] py-1 pe-2 ps-1">
              <span
                className="grid size-6 place-items-center rounded-md text-[10px] font-bold text-white"
                style={{ background: "var(--brand)" }}
              >
                {userName.slice(0, 1).toUpperCase()}
              </span>
              <div className="hidden leading-tight sm:block">
                <div className="max-w-28 truncate text-xs font-semibold">{userName}</div>
                <div className="text-[10px] muted">{roleLabel}</div>
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 sm:px-6 sm:py-7">{children}</main>
      </div>
    </div>
  );
}
