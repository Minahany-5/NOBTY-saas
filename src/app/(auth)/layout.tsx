import Link from "next/link";
import { CalendarCheck, QrCode, Scissors, Users } from "lucide-react";
import { resolveLocale, resolveTheme } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { LocaleSwitch, ThemeToggle } from "@/components/preferences";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const locale = await resolveLocale();
  const theme = await resolveTheme();
  const t = translator(locale);

  const bullets =
    locale === "ar"
      ? [
          "حجز إلكتروني بلا تعارض",
          "طابور QR مباشر للعملاء",
          "ملفات عملاء وولاء",
          "تذكيرات بالبريد وواتساب",
        ]
      : [
          "Online booking with zero double-bookings",
          "QR live queue your customers can follow",
          "Customer profiles and loyalty",
          "Email and WhatsApp reminders",
        ];

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.05fr_1fr]">
      <aside
        className="relative hidden flex-col justify-between overflow-hidden p-10 text-white lg:flex"
        style={{ background: "linear-gradient(150deg, #0b857c 0%, #0e5551 55%, #0c2f2d 100%)" }}
      >
        <Link href="/" className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-8 place-items-center rounded-lg bg-white/15">
            <Scissors size={16} />
          </span>
          {t("app.name")}
        </Link>

        <div className="max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">{t("app.tagline")}</h2>
          <ul className="mt-7 space-y-3 text-sm text-white/85">
            {bullets.map((item, index) => {
              const Icon = [CalendarCheck, QrCode, Users, QrCode][index];
              return (
                <li key={item} className="flex items-center gap-3">
                  <span className="grid size-7 place-items-center rounded-md bg-white/10">
                    <Icon size={14} />
                  </span>
                  {item}
                </li>
              );
            })}
          </ul>
        </div>

        <p className="text-xs text-white/60">
          {locale === "ar" ? "مصمم لمصر — ثم للعالم." : "Built for Egypt — ready for the world."}
        </p>
      </aside>

      <main className="flex flex-col">
        <div className="flex items-center justify-between gap-2 p-4 lg:justify-end">
          <Link href="/" className="flex items-center gap-2 text-sm font-semibold lg:hidden">
            <Scissors size={16} />
            {t("app.name")}
          </Link>
          <div className="flex items-center gap-1">
            <LocaleSwitch current={locale} />
            <ThemeToggle current={theme} />
          </div>
        </div>
        <div className="flex flex-1 items-start justify-center px-4 pb-16 pt-4 sm:items-center sm:pt-0">
          <div className="w-full max-w-md">{children}</div>
        </div>
      </main>
    </div>
  );
}
