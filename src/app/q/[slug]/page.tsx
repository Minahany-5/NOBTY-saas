import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { Scissors, Users } from "lucide-react";
import { db } from "@/db";
import { branches, businesses, customers, queueEntries, services, staff } from "@/db/schema";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { Card } from "@/components/ui";
import { QueueJoinForm } from "@/components/public-flows";
import { LocaleSwitch } from "@/components/preferences";

export const metadata = { title: "Join the queue" };

export default async function QueueJoinPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [business] = await db
    .select()
    .from(businesses)
    .where(and(eq(businesses.slug, slug), eq(businesses.isActive, true), eq(businesses.queueEnabled, true)))
    .limit(1);
  if (!business) notFound();

  const locale = await resolveLocale(business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const [serviceRows, staffRows, branchRows, live] = await Promise.all([
    db
      .select({ id: services.id, name: services.name, nameAr: services.nameAr, durationMinutes: services.durationMinutes })
      .from(services)
      .where(and(eq(services.businessId, business.id), eq(services.isActive, true)))
      .orderBy(asc(services.name)),
    db
      .select({ id: staff.id, name: staff.name })
      .from(staff)
      .where(and(eq(staff.businessId, business.id), eq(staff.isActive, true))),
    db
      .select({ id: branches.id, name: branches.name })
      .from(branches)
      .where(and(eq(branches.businessId, business.id), eq(branches.isActive, true)))
      .orderBy(asc(branches.name)),
    db
      .select({
        ticketNumber: queueEntries.ticketNumber,
        status: queueEntries.status,
        customerName: customers.name,
      })
      .from(queueEntries)
      .innerJoin(customers, eq(customers.id, queueEntries.customerId))
      .where(
        and(
          eq(queueEntries.businessId, business.id),
          inArray(queueEntries.status, ["called", "serving", "waiting"]),
        ),
      )
      .orderBy(asc(queueEntries.status), asc(queueEntries.joinedAt))
      .limit(4),
  ]);

  const waiting = live.filter((row) => row.status === "waiting").length;
  const serving = live.find((row) => row.status === "serving" || row.status === "called");

  return (
    <div className="mx-auto min-h-dvh max-w-md px-4 py-6">
      <header className="mb-4 flex items-center justify-between">
        <Link href={`/b/${business.slug}`} className="flex items-center gap-2 text-sm font-semibold">
          <span className="grid size-8 place-items-center rounded-lg text-white" style={{ background: business.brandColor }}>
            <Scissors size={15} />
          </span>
          {business.name}
        </Link>
        <LocaleSwitch current={locale} />
      </header>

      {serving ? (
        <div
          className="mb-3 rounded-2xl p-4 text-center text-white"
          style={{ background: `linear-gradient(135deg, ${business.brandColor}, #0e5553)` }}
        >
          <p className="text-[11px] uppercase tracking-[0.2em] opacity-80">{t("queue.displayTitle")}</p>
          <p className="text-5xl font-bold tabular-nums">#{serving.ticketNumber}</p>
          <p className="mt-1 text-xs opacity-80">
            {waiting} {t("queue.waiting")}
          </p>
        </div>
      ) : null}

      <Card>
        <div className="mb-4">
          <h1 className="text-lg font-semibold tracking-tight">{t("queue.joinTitle")}</h1>
          <p className="text-sm muted">{t("queue.joinSubtitle")}</p>
        </div>
        <QueueJoinForm
          slug={business.slug}
          locale={locale}
          services={serviceRows}
          staff={staffRows}
          branches={branchRows}
        />
        <p className="mt-3 flex items-center justify-center gap-1 text-[11px] muted">
          <Users size={12} />
          {waiting} {t("queue.waiting")}
        </p>
      </Card>

      <p className="mt-4 text-center text-[11px] muted">
        <Link href="/" className="font-semibold" style={{ color: "var(--brand)" }}>
          NOBTY
        </Link>
      </p>
    </div>
  );
}
