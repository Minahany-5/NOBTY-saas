import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { and, asc, eq } from "drizzle-orm";
import { Clock, MapPin, Phone, QrCode, Scissors } from "lucide-react";
import { db } from "@/db";
import { branches, businesses, services, staff, staffServices } from "@/db/schema";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card } from "@/components/ui";
import { BookingWizard } from "@/components/booking-wizard";
import { LocaleSwitch, ThemeToggle } from "@/components/preferences";
import { dateKey } from "@/lib/time";

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  try {
    const [business] = await db.select({ name: businesses.name, description: businesses.description }).from(businesses).where(eq(businesses.slug, slug)).limit(1);
    if (business) {
      return {
        title: `${business.name} — Book online`,
        description: business.description ?? `Book an appointment at ${business.name}.`,
      };
    }
  } catch {
    // no database during build/prerender
  }
  return { title: "Book online" };
}

export default async function PublicBusinessPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [business] = await db
    .select()
    .from(businesses)
    .where(and(eq(businesses.slug, slug), eq(businesses.isActive, true)))
    .limit(1);
  if (!business) notFound();

  const locale = await resolveLocale(business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);
  const theme = "light";

  const [serviceRows, staffRows, branchRows, assignments] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.businessId, business.id), eq(services.isActive, true)))
      .orderBy(asc(services.name)),
    db
      .select({ id: staff.id, name: staff.name, color: staff.color, branchId: staff.branchId })
      .from(staff)
      .where(and(eq(staff.businessId, business.id), eq(staff.isActive, true))),
    db
      .select({ id: branches.id, name: branches.name, openTime: branches.openTime, closeTime: branches.closeTime })
      .from(branches)
      .where(and(eq(branches.businessId, business.id), eq(branches.isActive, true))),
    db
      .select({ staffId: staffServices.staffId, serviceId: staffServices.serviceId })
      .from(staffServices)
      .innerJoin(staff, eq(staff.id, staffServices.staffId))
      .where(eq(staff.businessId, business.id)),
  ]);

  const staffOptions = staffRows.map((member) => ({
    ...member,
    serviceIds: assignments.filter((row) => row.staffId === member.id).map((row) => row.serviceId),
  }));

  return (
    <div className="min-h-dvh" style={{ background: "var(--bg)" }}>
      <header className="border-b border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <span
              className="grid size-10 place-items-center rounded-xl text-white"
              style={{ background: business.brandColor }}
            >
              <Scissors size={18} />
            </span>
            <div>
              <h1 className="text-sm font-semibold leading-tight">{business.name}</h1>
              <p className="text-xs muted">{[business.city, business.address].filter(Boolean).join(" · ")}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <LocaleSwitch current={locale} />
            <ThemeToggle current={theme} />
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-4xl gap-4 px-4 py-6 md:grid-cols-[1fr_300px]">
        <Card>
          <div className="mb-4">
            <h2 className="text-lg font-semibold tracking-tight">{t("booking.title")}</h2>
            <p className="text-sm muted">{t("booking.subtitle")}</p>
          </div>

          {business.bookingEnabled ? (
            <BookingWizard
              mode="public"
              slug={business.slug}
              locale={locale}
              currency={business.currency}
              services={serviceRows.map((service) => ({
                id: service.id,
                name: service.name,
                nameAr: service.nameAr,
                price: service.price,
                durationMinutes: service.durationMinutes,
              }))}
              staff={staffOptions}
              branches={branchRows.map((branch) => ({ id: branch.id, name: branch.name }))}
              today={dateKey(new Date(), business.timezone)}
            />
          ) : (
            <div className="alert">
              {locale === "ar" ? "الحجز الإلكتروني متوقف حاليًا — اتصل بنا." : "Online booking is paused — please call us."}
            </div>
          )}
        </Card>

        <aside className="grid content-start gap-4">
          <Card>
            <h3 className="section-title mb-2">{business.name}</h3>
            {business.description ? <p className="mb-3 text-sm leading-relaxed muted">{business.description}</p> : null}
            <ul className="grid gap-2 text-sm">
              {business.address ? (
                <li className="flex items-start gap-2">
                  <MapPin size={15} className="mt-0.5 shrink-0 muted" />
                  <span>
                    {business.address}
                    {business.city ? `, ${business.city}` : ""}
                  </span>
                </li>
              ) : null}
              {business.phone ? (
                <li className="flex items-center gap-2" dir="ltr">
                  <Phone size={15} className="shrink-0 muted" />
                  <a href={`tel:${business.phone}`} className="hover:underline">
                    {business.phone}
                  </a>
                </li>
              ) : null}
              {branchRows[0] ? (
                <li className="flex items-center gap-2">
                  <Clock size={15} className="shrink-0 muted" />
                  <span>
                    {branchRows[0].openTime} – {branchRows[0].closeTime}
                  </span>
                </li>
              ) : null}
            </ul>
          </Card>

          {business.queueEnabled ? (
            <Card>
              <h3 className="section-title mb-1">{t("queue.joinTitle")}</h3>
              <p className="mb-3 text-xs muted">{t("queue.joinSubtitle")}</p>
              <Link href={`/q/${business.slug}`} className="btn btn-secondary w-full">
                <QrCode size={15} />
                {t("queue.join")}
              </Link>
            </Card>
          ) : null}

          <p className="px-1 text-center text-[11px] muted">
            {locale === "ar" ? "مدعوم بواسطة" : "Powered by"}{" "}
            <Link href="/" className="font-semibold" style={{ color: "var(--brand)" }}>
              NOBTY
            </Link>
          </p>
        </aside>
      </main>
    </div>
  );
}
