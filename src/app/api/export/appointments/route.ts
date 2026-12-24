import { NextResponse } from "next/server";
import { and, asc, eq, gte, lt } from "drizzle-orm";
import { db } from "@/db";
import { appointments, customers, services, staff } from "@/db/schema";
import { requireAuthContext } from "@/lib/tenant";
import { monthRange, dateKey } from "@/lib/time";
import { csvEscape } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const ctx = await requireAuthContext("/dashboard/analytics");
  const url = new URL(request.url);
  const month = url.searchParams.get("month");
  const now = new Date();
  const currentKey = dateKey(now, ctx.business.timezone);
  const key = month && /^\d{4}-\d{2}-\d{2}$/.test(month) ? month : `${currentKey.slice(0, 7)}-01`;
  const range = monthRange(key, ctx.business.timezone);

  const rows = await db
    .select({
      startsAt: appointments.startsAt,
      status: appointments.status,
      price: appointments.price,
      source: appointments.source,
      customer: customers.name,
      phone: customers.phone,
      service: services.name,
      staff: staff.name,
    })
    .from(appointments)
    .innerJoin(customers, eq(customers.id, appointments.customerId))
    .leftJoin(services, eq(services.id, appointments.serviceId))
    .leftJoin(staff, eq(staff.id, appointments.staffId))
    .where(
      and(
        eq(appointments.businessId, ctx.business.id),
        gte(appointments.startsAt, range.start),
        lt(appointments.startsAt, range.end),
      ),
    )
    .orderBy(asc(appointments.startsAt));

  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: ctx.business.timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  const header = ["date", "time", "customer", "phone", "service", "staff", "status", "source", "price", "currency"];
  const lines = [header.join(",")];
  for (const row of rows) {
    const parts = formatter.formatToParts(row.startsAt);
    const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
    lines.push(
      [
        `${get("year")}-${get("month")}-${get("day")}`,
        `${get("hour")}:${get("minute")}`,
        row.customer,
        row.phone,
        row.service ?? "",
        row.staff ?? "",
        row.status,
        row.source,
        row.price,
        ctx.business.currency,
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  return new NextResponse(`\uFEFF${lines.join("\n")}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="nobty-appointments-${key.slice(0, 7)}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
