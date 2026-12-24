import type { Metadata, Viewport } from "next";
import "./globals.css";
import { bootstrapOnce } from "@/lib/boot";
import { dir, type Locale } from "@/lib/i18n";
import { resolveLocale, resolveTheme } from "@/lib/locale";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: {
    default: "NOBTY — bookings, live queue and CRM for service businesses",
    template: "%s · NOBTY",
  },
  description:
    "NOBTY runs online booking, a QR live queue, staff schedules, CRM and reminders for barbershops, salons, spas and clinics. Arabic and English.",
  applicationName: "NOBTY",
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f6f6f4" },
    { media: "(prefers-color-scheme: dark)", color: "#0c0d0d" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await resolveLocale();
  const theme = await resolveTheme();

  if (process.env.DATABASE_URL && process.env.NEXT_PHASE !== "phase-production-build") {
    // Idempotent, once per process; failures are logged, never thrown at users.
    await bootstrapOnce();
  }

  return (
    <html lang={locale} dir={dir(locale as Locale)} className={theme === "dark" ? "dark" : ""} suppressHydrationWarning>
      <body className="min-h-dvh antialiased">{children}</body>
    </html>
  );
}
