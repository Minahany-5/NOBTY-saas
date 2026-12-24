import { notFound } from "next/navigation";
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import { businesses, customers, queueEntries, services } from "@/db/schema";
import { resolveLocale } from "@/lib/locale";
import { translator } from "@/lib/i18n";
import { AutoRefresh } from "@/components/public-flows";

export const metadata = { title: "Now serving" };

export default async function DisplayPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [business] = await db
    .select()
    .from(businesses)
    .where(and(eq(businesses.slug, slug), eq(businesses.isActive, true)))
    .limit(1);
  if (!business) notFound();

  const locale = await resolveLocale(business.locale === "ar" ? "ar" : "en");
  const t = translator(locale);

  const rows = await db
    .select({
      id: queueEntries.id,
      ticketNumber: queueEntries.ticketNumber,
      status: queueEntries.status,
      customerName: customers.name,
      serviceName: services.name,
      serviceNameAr: services.nameAr,
    })
    .from(queueEntries)
    .innerJoin(customers, eq(customers.id, queueEntries.customerId))
    .leftJoin(services, eq(services.id, queueEntries.serviceId))
    .where(
      and(
        eq(queueEntries.businessId, business.id),
        inArray(queueEntries.status, ["called", "serving", "waiting"]),
      ),
    )
    .orderBy(asc(queueEntries.status), asc(queueEntries.joinedAt))
    .limit(8);

  const current = rows.find((row) => row.status === "serving") ?? rows.find((row) => row.status === "called");
  const next = rows.filter((row) => row.id !== current?.id).slice(0, 5);
  const waiting = rows.filter((row) => row.status === "waiting").length;

  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr_auto] bg-[#07110f] p-5 text-white sm:p-8">
      <AutoRefresh seconds={10} />
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid size-11 place-items-center rounded-xl text-lg font-bold" style={{ background: business.brandColor }}>
            {business.name.slice(0, 1)}
          </span>
          <div>
            <h1 className="text-xl font-semibold">{business.name}</h1>
            <p className="text-xs text-white/50">{business.city}</p>
          </div>
        </div>
        <div className="text-end text-xs text-white/50">
          <p className="uppercase tracking-[0.25em]">{t("queue.waiting")}</p>
          <p className="text-2xl font-semibold tabular-nums text-white">{waiting}</p>
        </div>
      </header>

      <main className="my-4 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <section
          className="grid place-items-center rounded-3xl p-8 text-center"
          style={{ background: `linear-gradient(140deg, ${business.brandColor}, #0b3d39)` }}
        >
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-white/70">{t("queue.displayTitle")}</p>
            <p className="mt-2 text-[clamp(4rem,16vw,11rem)] font-bold leading-none tabular-nums">
              {current ? `#${current.ticketNumber}` : "—"}
            </p>
            <p className="mt-2 text-lg text-white/85">
              {current?.customerName ?? (locale === "ar" ? "لا أحد الآن" : "Nobody yet")}
            </p>
            {current?.serviceName ? (
              <p className="text-sm text-white/60">
                {locale === "ar" && current.serviceNameAr ? current.serviceNameAr : current.serviceName}
              </p>
            ) : null}
          </div>
        </section>

        <section className="rounded-3xl border border-white/10 bg-white/5 p-5">
          <h2 className="mb-3 text-xs uppercase tracking-[0.25em] text-white/50">{t("queue.displayNext")}</h2>
          <ul className="grid gap-2">
            {next.length === 0 ? (
              <li className="py-10 text-center text-sm text-white/40">{t("queue.empty")}</li>
            ) : (
              next.map((row) => (
                <li key={row.id} className="flex items-center justify-between rounded-xl bg-white/5 px-4 py-3">
                  <span className="text-2xl font-semibold tabular-nums">#{row.ticketNumber}</span>
                  <span className="truncate text-sm text-white/60">{row.customerName}</span>
                </li>
              ))
            )}
          </ul>
        </section>
      </main>

      <footer className="flex items-center justify-between text-xs text-white/40">
        <span>
          {locale === "ar" ? "شاشة الطابور المباشرة" : "Live queue display"} · {t("queue.scanQr")}
        </span>
        <span>NOBTY</span>
      </footer>
    </div>
  );
}
