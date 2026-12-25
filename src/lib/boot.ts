import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  branches,
  businessMembers,
  businesses,
  customers,
  platformSettings,
  services,
  staff,
  staffServices,
  subscriptionPlans,
  subscriptions,
  users,
} from "@/db/schema";
import { env, requireEnv } from "./env";
import { hashPassword } from "./security";
import { newToken } from "./security";

/**
 * Idempotent platform bootstrap: default plans, default settings, the super
 * admin from env, and (only when explicitly enabled) demo data.
 * Runs once per process, on first authenticated page/API touch.
 */

const BOOT_KEY = "__nobty_boot__";

export const DEFAULT_PLANS = [
  {
    code: "free",
    name: "Free",
    nameAr: "مجانية",
    description: "One branch, up to three staff, online booking and QR queue.",
    priceMonthly: "0",
    priceYearly: "0",
    maxBranches: 1,
    maxStaff: 3,
    features: ["1 branch", "3 staff", "Online booking", "QR queue", "Email reminders"],
    sort: 1,
  },
  {
    code: "pro",
    name: "Pro",
    nameAr: "برو",
    description: "Three branches, fifteen staff, analytics and the AI assistant.",
    priceMonthly: "499",
    priceYearly: "4990",
    maxBranches: 3,
    maxStaff: 15,
    features: [
      "3 branches",
      "15 staff",
      "Analytics",
      "AI assistant",
      "WhatsApp reminders",
      "CSV export",
    ],
    sort: 2,
  },
  {
    code: "business",
    name: "Business",
    nameAr: "بزنس",
    description: "Unlimited branches and staff, priority support and custom branding.",
    priceMonthly: "1299",
    priceYearly: "12990",
    maxBranches: 25,
    maxStaff: 200,
    features: [
      "Unlimited branches",
      "Unlimited staff",
      "Custom branding",
      "Priority support",
      "AI assistant",
      "WhatsApp reminders",
    ],
    sort: 3,
  },
] as const;

export async function initialisePlatform(): Promise<void> {
  // Plans
  const planCount = await db.select({ count: sql<number>`count(*)::int` }).from(subscriptionPlans);
  if (Number(planCount[0]?.count ?? 0) === 0) {
    await db.insert(subscriptionPlans).values(
      DEFAULT_PLANS.map((plan) => ({
        code: plan.code,
        name: plan.name,
        nameAr: plan.nameAr,
        description: plan.description,
        priceMonthly: plan.priceMonthly,
        priceYearly: plan.priceYearly,
        maxBranches: plan.maxBranches,
        maxStaff: plan.maxStaff,
        features: [...plan.features],
        sort: plan.sort,
      })),
    );
  }

  // Platform settings
  await db
    .insert(platformSettings)
    .values({
      key: "payment_instructions",
      value: {
        text: "Transfer to InstaPay 01000000000 or bank account 1234-5678-9012 (NOBTY). Submit the reference below and we verify within one business day.",
      },
    })
    .onConflictDoNothing();
  await db
    .insert(platformSettings)
    .values({ key: "support_email", value: { text: "support@nobty.app" } })
    .onConflictDoNothing();
  await db
    .insert(platformSettings)
    .values({ key: "signup_enabled", value: { enabled: true } })
    .onConflictDoNothing();

  // Super admin
  const email = env("SUPER_ADMIN_EMAIL");
  const password = env("SUPER_ADMIN_PASSWORD");
  if (email && password) {
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`)
      .limit(1);
    if (!existing[0]) {
      await db.insert(users).values({
        email: email.toLowerCase(),
        name: "Platform Admin",
        passwordHash: await hashPassword(password),
        role: "super_admin",
        emailVerifiedAt: new Date(),
        locale: "en",
      });
    } else {
      await db
        .update(users)
        .set({ role: "super_admin" })
        .where(and(eq(users.id, existing[0].id), eq(users.role, "user")));
    }
  }

  if (env("SEED_DEMO_DATA") === "true") {
    await seedDemoData();
  }
}

/** One demo tenant with a ready-made catalogue, used for previews only. */
export async function seedDemoData(): Promise<void> {
  const demoEmail = "demo@nobty.local";
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${demoEmail}`)
    .limit(1);
  let ownerId = existing?.id;

  if (!ownerId) {
    const [owner] = await db
      .insert(users)
      .values({
        email: demoEmail,
        name: "Demo Owner",
        passwordHash: await hashPassword("DemoPassw0rd!"),
        emailVerifiedAt: new Date(),
        locale: "ar",
      })
      .returning({ id: users.id });
    ownerId = owner.id;
  }

  const [alreadyBusiness] = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.slug, "the-cut"))
    .limit(1);
  if (alreadyBusiness) return;

  const [business] = await db
    .insert(businesses)
    .values({
      name: "The Cut Barbershop",
      slug: "the-cut",
      category: "barbershop",
      description: "Classic cuts, hot-towel shaves and a queue that actually moves.",
      phone: "+201000000001",
      email: demoEmail,
      address: "12 Road 9, Maadi",
      city: "Cairo",
      timezone: "Africa/Cairo",
      currency: "EGP",
      locale: "ar",
      brandColor: "#0f766e",
    })
    .returning();

  await db.insert(businessMembers).values({ businessId: business.id, userId: ownerId, role: "owner" });

  const [branch] = await db
    .insert(branches)
    .values({
      businessId: business.id,
      name: "Maadi",
      address: "12 Road 9, Maadi",
      city: "Cairo",
      timezone: "Africa/Cairo",
      openTime: "10:00",
      closeTime: "22:00",
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    })
    .returning();

  const serviceRows = await db
    .insert(services)
    .values([
      { businessId: business.id, name: "Haircut", nameAr: "حلاقة شعر", durationMinutes: 30, price: "150", category: "Hair" },
      { businessId: business.id, name: "Beard trim", nameAr: "تحديد لحية", durationMinutes: 20, price: "80", category: "Hair" },
      { businessId: business.id, name: "Hot-towel shave", nameAr: "حلاقة بالمنشفة", durationMinutes: 40, price: "200", category: "Shave" },
      { businessId: business.id, name: "Kids cut", nameAr: "حلاقة أطفال", durationMinutes: 25, price: "100", category: "Hair" },
    ])
    .returning();

  const staffRows = await db
    .insert(staff)
    .values([
      { businessId: business.id, branchId: branch.id, name: "Karim Adel", title: "Master barber", color: "#0f766e", commissionPercent: "35" },
      { businessId: business.id, branchId: branch.id, name: "Youssef Sami", title: "Barber", color: "#b45309", commissionPercent: "30" },
      { businessId: business.id, branchId: branch.id, name: "Mona Hany", title: "Stylist", color: "#7e22ce", commissionPercent: "30" },
    ])
    .returning();

  await db.insert(staffServices).values(
    staffRows.flatMap((member, index) =>
      serviceRows
        .filter((_, serviceIndex) => index === 0 || serviceIndex !== 2 || index === 2)
        .map((service) => ({ staffId: member.id, serviceId: service.id })),
    ),
  );

  await db.insert(customers).values([
    { businessId: business.id, name: "Ahmed Mostafa", phone: "+201000000010", email: "ahmed@example.com", loyaltyPoints: 120, visits: 8, totalSpent: "1250" },
    { businessId: business.id, name: "Sara Ibrahim", phone: "+201000000011", loyaltyPoints: 40, visits: 3, totalSpent: "420" },
    { businessId: business.id, name: "Omar Khaled", phone: "+201000000012", loyaltyPoints: 15, visits: 1, totalSpent: "150" },
  ]);

  const [plan] = await db
    .select({ id: subscriptionPlans.id })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, "pro"))
    .limit(1);

  if (plan) {
    await db.insert(subscriptions).values({
      businessId: business.id,
      planId: plan.id,
      status: "active",
      interval: "monthly",
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });
  }

  void newToken; // keep the import meaningful for future demo tokens
}

export function bootstrapOnce(): Promise<void> {
  const bag = globalThis as unknown as Record<string, Promise<void> | undefined>;
  if (!bag[BOOT_KEY]) {
    bag[BOOT_KEY] = initialisePlatform().catch((error) => {
      delete bag[BOOT_KEY];
      console.error("[boot] initialisation failed:", error instanceof Error ? error.message : error);
    });
  }
  return bag[BOOT_KEY] as Promise<void>;
}

export function requireSuperAdminEnv(): { email: string; password: string } {
  return { email: requireEnv("SUPER_ADMIN_EMAIL"), password: requireEnv("SUPER_ADMIN_PASSWORD") };
}
