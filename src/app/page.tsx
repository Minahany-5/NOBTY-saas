import Link from "next/link";
import {
  ArrowRight,
  BellRing,
  CalendarCheck,
  Check,
  LineChart,
  QrCode,
  Scissors,
  Sparkles,
  Users,
  Wallet,
} from "lucide-react";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { subscriptionPlans } from "@/db/schema";
import { DEFAULT_PLANS } from "@/lib/boot";
import { getSessionUser } from "@/lib/session";
import { demoBusinessSlug } from "@/lib/showcase";
import { resolveLocale, resolveTheme } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { formatMoney } from "@/lib/format";
import { LocaleSwitch, ThemeToggle } from "@/components/preferences";

type Plan = {
  code: string;
  name: string;
  nameAr: string | null;
  description: string | null;
  priceMonthly: string;
  priceYearly: string;
  currency: string;
  features: string[];
  maxBranches: number;
  maxStaff: number;
};

async function loadPlans(): Promise<Plan[]> {
  try {
    const rows = await db
      .select()
      .from(subscriptionPlans)
      .where(sql`${subscriptionPlans.isActive} = true`)
      .orderBy(subscriptionPlans.sort);
    if (rows.length > 0) {
      return rows.map((row) => ({
        code: row.code,
        name: row.name,
        nameAr: row.nameAr,
        description: row.description,
        priceMonthly: row.priceMonthly,
        priceYearly: row.priceYearly,
        currency: row.currency,
        features: row.features,
        maxBranches: row.maxBranches,
        maxStaff: row.maxStaff,
      }));
    }
  } catch {
    // no database yet — marketing still renders
  }
  return DEFAULT_PLANS.map((plan) => ({
    code: plan.code,
    name: plan.name,
    nameAr: plan.nameAr,
    description: plan.description,
    priceMonthly: plan.priceMonthly,
    priceYearly: plan.priceYearly,
    currency: "EGP",
    features: [...plan.features],
    maxBranches: plan.maxBranches,
    maxStaff: plan.maxStaff,
  }));
}

export default async function LandingPage() {
  const locale = await resolveLocale();
  const theme = await resolveTheme();
  const t = translator(locale);
  const [plans, user] = await Promise.all([loadPlans(), getSessionUser()]);
  // Only advertise the showcase tenant when demo data was actually seeded,
  // otherwise production would link visitors to a 404.
  const demoSlug = demoBusinessSlug();

  const features = [
    { icon: CalendarCheck, title: t("landing.feature.booking.title"), body: t("landing.feature.booking.body") },
    { icon: QrCode, title: t("landing.feature.queue.title"), body: t("landing.feature.queue.body") },
    { icon: Users, title: t("landing.feature.crm.title"), body: t("landing.feature.crm.body") },
    { icon: BellRing, title: t("landing.feature.notify.title"), body: t("landing.feature.notify.body") },
    { icon: LineChart, title: t("landing.feature.analytics.title"), body: t("landing.feature.analytics.body") },
    { icon: Wallet, title: t("landing.feature.billing.title"), body: t("landing.feature.billing.body") },
  ];

  return (
    <div className="min-h-dvh" style={{ background: "var(--bg)" }}>
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--bg)_88%,transparent)] backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4">
          <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight">
            <span
              className="grid size-8 place-items-center rounded-lg text-[var(--brand-fg)]"
              style={{ background: "var(--brand)" }}
            >
              <Scissors size={16} />
            </span>
            <span className="text-[15px]">{t("app.name")}</span>
          </Link>

          <nav className="hidden items-center gap-1 text-sm md:flex">
            <a className="btn btn-ghost" href="#features">
              {t("nav.features")}
            </a>
            <a className="btn btn-ghost" href="#pricing">
              {t("nav.pricing")}
            </a>
            {demoSlug ? (
              <Link className="btn btn-ghost" href={`/b/${demoSlug}`}>
                {t("nav.queue")}
              </Link>
            ) : null}
          </nav>

          <div className="flex items-center gap-1">
            <LocaleSwitch current={locale} />
            <ThemeToggle current={theme} />
            {user ? (
              <Link className="btn btn-primary btn-sm" href="/dashboard">
                {t("nav.dashboard")}
                <ArrowRight size={14} />
              </Link>
            ) : (
              <>
                <Link className="btn btn-ghost btn-sm" href="/login">
                  {t("nav.login")}
                </Link>
                <Link className="btn btn-primary btn-sm" href="/register">
                  {t("nav.register")}
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-x-0 -top-40 h-[420px] opacity-70 blur-3xl"
            style={{
              background:
                "radial-gradient(45% 55% at 50% 40%, color-mix(in srgb, var(--brand) 28%, transparent), transparent 70%)",
            }}
          />
          <div className="relative mx-auto grid max-w-6xl gap-10 px-4 pb-16 pt-14 md:grid-cols-[1.1fr_0.9fr] md:items-center md:pb-24 md:pt-20">
            <div>
              <span className="badge badge-brand mb-5 inline-flex">
                <Sparkles size={13} />
                {t("landing.hero.badge")}
              </span>
              <h1 className="text-4xl font-semibold leading-[1.08] tracking-tight sm:text-5xl">
                {t("landing.hero.title")}
              </h1>
              <p className="mt-5 max-w-xl text-base leading-relaxed muted">{t("landing.hero.subtitle")}</p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link className="btn btn-primary" href="/register">
                  {t("landing.hero.cta")}
                  <ArrowRight size={16} />
                </Link>
                {demoSlug ? (
                  <Link className="btn btn-secondary" href={`/b/${demoSlug}`}>
                    {t("landing.hero.secondary")}
                  </Link>
                ) : (
                  <Link className="btn btn-secondary" href="/login">
                    {t("nav.login")}
                  </Link>
                )}
              </div>
              <dl className="mt-9 grid max-w-lg grid-cols-3 gap-4 text-sm">
                {[
                  ["0", locale === "ar" ? "تعارض في الحجز" : "double bookings"],
                  ["<10s", locale === "ar" ? "لتأكيد الحجز" : "to confirm a booking"],
                  ["AR / EN", locale === "ar" ? "دعم كامل" : "fully bilingual"],
                ].map(([value, label]) => (
                  <div key={label}>
                    <dt className="text-xl font-semibold tracking-tight">{value}</dt>
                    <dd className="text-xs muted">{label}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {/* Product preview */}
            <div className="relative">
              <div className="card overflow-hidden p-0 shadow-xl">
                <div className="flex items-center justify-between border-b border-[var(--border)] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="size-2 rounded-full bg-red-400" />
                    <span className="size-2 rounded-full bg-amber-400" />
                    <span className="size-2 rounded-full bg-emerald-400" />
                  </div>
                  <span className="text-xs muted">{locale === "ar" ? "طابور مباشر" : "Live queue"}</span>
                </div>
                <div className="space-y-3 p-4">
                  <div
                    className="rounded-xl p-4 text-center text-white"
                    style={{ background: "linear-gradient(135deg, var(--brand), #0e5551)" }}
                  >
                    <div className="text-xs uppercase tracking-widest opacity-80">
                      {locale === "ar" ? "يُخدم الآن" : "Now serving"}
                    </div>
                    <div className="mt-1 text-5xl font-bold tabular-nums">A24</div>
                    <div className="mt-1 text-xs opacity-80">Karim · {locale === "ar" ? "حلاقة شعر" : "Haircut"}</div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    {[
                      ["A25", locale === "ar" ? "التالي" : "next"],
                      ["A26", `${locale === "ar" ? "٨" : "8"} min`],
                      ["A27", `${locale === "ar" ? "٢٠" : "20"} min`],
                    ].map(([ticket, note]) => (
                      <div key={ticket} className="rounded-lg border border-[var(--border)] bg-[var(--surface-2)] p-2">
                        <div className="font-semibold tabular-nums">{ticket}</div>
                        <div className="muted">{note}</div>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between rounded-lg border border-[var(--border)] px-3 py-2 text-xs">
                    <span className="muted">{locale === "ar" ? "حجوزات اليوم" : "Bookings today"}</span>
                    <span className="font-semibold">18 / 24</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="border-t border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("landing.features.title")}</h2>
            <p className="mt-2 text-sm muted">{t("landing.features.subtitle")}</p>
            <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {features.map(({ icon: Icon, title, body }) => (
                <div key={title} className="card card-pad">
                  <span
                    className="mb-3 grid size-9 place-items-center rounded-lg"
                    style={{ background: "color-mix(in srgb, var(--brand) 12%, transparent)", color: "var(--brand)" }}
                  >
                    <Icon size={18} />
                  </span>
                  <h3 className="text-sm font-semibold">{title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed muted">{body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-[var(--border)]">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("landing.pricing.title")}</h2>
                <p className="mt-2 max-w-xl text-sm muted">{t("landing.pricing.subtitle")}</p>
              </div>
              <span className="badge badge-green">
                <Check size={12} /> {t("landing.pricing.save")}
              </span>
            </div>

            <div className="mt-8 grid gap-4 md:grid-cols-3">
              {plans.map((plan, index) => {
                const popular = plan.code === "pro";
                const isArabic = locale === "ar";
                const yearly = plan.priceYearly !== "0";
                return (
                  <div
                    key={plan.code}
                    className={`card card-pad flex flex-col ${popular ? "ring-2" : ""}`}
                    style={popular ? { borderColor: "var(--brand)", boxShadow: "0 12px 40px -18px var(--brand)" } : undefined}
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-semibold">{isArabic ? plan.nameAr ?? plan.name : plan.name}</h3>
                      {popular ? <span className="badge badge-brand">{t("landing.pricing.popular")}</span> : null}
                    </div>
                    <p className="mt-1 min-h-10 text-xs leading-relaxed muted">{plan.description}</p>
                    <div className="mt-4 flex items-baseline gap-1">
                      <span className="text-3xl font-semibold tracking-tight">
                        {Number(plan.priceMonthly) === 0 ? (isArabic ? "مجانًا" : "Free") : formatMoney(plan.priceMonthly, plan.currency, locale)}
                      </span>
                      {Number(plan.priceMonthly) > 0 ? (
                        <span className="text-xs muted">{t("landing.pricing.perMonth")}</span>
                      ) : null}
                    </div>
                    {yearly ? (
                      <p className="mt-1 text-xs muted">
                        {formatMoney(plan.priceYearly, plan.currency, locale)} {t("landing.pricing.perYear")}
                      </p>
                    ) : (
                      <p className="mt-1 text-xs muted">{isArabic ? "للبداية" : "to get started"}</p>
                    )}
                    <ul className="mt-4 space-y-2 text-sm">
                      {plan.features.slice(0, 6).map((feature) => (
                        <li key={feature} className="flex items-start gap-2">
                          <Check size={15} className="mt-0.5 shrink-0" style={{ color: "var(--brand)" }} />
                          <span className="muted">{feature}</span>
                        </li>
                      ))}
                    </ul>
                    <Link
                      href={`/register?plan=${plan.code}`}
                      className={`btn mt-6 w-full ${popular ? "btn-primary" : "btn-secondary"}`}
                    >
                      {t("landing.pricing.cta")}
                    </Link>
                    {index === plans.length - 1 ? (
                      <p className="mt-2 text-center text-[11px] muted">
                        {isArabic ? "فروع غير محدودة عمليًا" : "Effectively unlimited branches"}
                      </p>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* CTA */}
        <section className="border-t border-[var(--border)] bg-[var(--surface)]">
          <div className="mx-auto max-w-6xl px-4 py-16">
            <div
              className="rounded-2xl px-6 py-10 text-center text-white sm:px-12"
              style={{ background: "linear-gradient(120deg, #0b857c, #0e5551 60%, #123f3c)" }}
            >
              <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">{t("landing.cta.title")}</h2>
              <p className="mx-auto mt-2 max-w-xl text-sm text-white/80">{t("landing.cta.body")}</p>
              <Link className="btn mt-6 bg-white text-[#0b4d48] hover:bg-white/90" href="/register">
                {t("landing.hero.cta")}
                <ArrowRight size={16} />
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border)]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-8 text-xs muted">
          <div className="flex items-center gap-2">
            <Scissors size={14} />
            <span>
              © {new Date().getFullYear()} NOBTY. {t("landing.footer.rights")}
            </span>
          </div>
          <nav className="flex items-center gap-4">
            <Link href="/privacy" className="hover:underline">
              {locale === "ar" ? "الخصوصية" : "Privacy"}
            </Link>
            <Link href="/terms" className="hover:underline">
              {locale === "ar" ? "الشروط" : "Terms"}
            </Link>
            <a href="mailto:support@nobty.app" className="hover:underline">
              {locale === "ar" ? "الدعم" : "Support"}
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
