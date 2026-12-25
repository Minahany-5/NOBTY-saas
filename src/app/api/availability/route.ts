import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { businesses } from "@/db/schema";
import { getAuthContext } from "@/lib/tenant";
import { getAvailability } from "@/lib/booking";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { formatTime } from "@/lib/format";
import { isValidDateKey } from "@/lib/time";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const slug = url.searchParams.get("slug");
  const serviceId = url.searchParams.get("serviceId");
  const date = url.searchParams.get("date");
  const staffId = url.searchParams.get("staffId") || null;
  const branchId = url.searchParams.get("branchId") || null;
  const locale = url.searchParams.get("locale") === "ar" ? "ar" : "en";

  if (!serviceId || !isValidDateKey(date)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

  const limit = await rateLimit(await clientKey("availability"), 120, 60);
  if (!limit.ok) return NextResponse.json({ error: "rate" }, { status: 429 });

  let business;
  let scopeBranchId: string | null = null;
  let scopeStaffId: string | null = null;

  if (slug) {
    const [row] = await db
      .select()
      .from(businesses)
      .where(and(eq(businesses.slug, slug), eq(businesses.isActive, true), eq(businesses.bookingEnabled, true)))
      .limit(1);
    business = row;
  } else {
    const ctx = await getAuthContext();
    if (!ctx) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    business = ctx.business;
    scopeBranchId = ctx.membership.branchId;
    scopeStaffId = ctx.membership.staffId;
  }

  if (!business) return NextResponse.json({ error: "not_found" }, { status: 404 });

  try {
    const result = await getAvailability({
      business,
      branchId,
      serviceId,
      staffId,
      date,
      scopeBranchId,
      scopeStaffId,
    });
    return NextResponse.json({
      closed: result.closed,
      timezone: business.timezone,
      slots: result.slots.map((slot) => ({
        start: slot.start,
        end: slot.end,
        label: formatTime(slot.start, business.timezone, locale),
        staffIds: slot.staffIds,
      })),
    });
  } catch (error) {
    console.error("[availability]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "server" }, { status: 500 });
  }
}
