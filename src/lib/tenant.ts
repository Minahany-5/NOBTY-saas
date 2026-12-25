import "server-only";
import { cache } from "react";
import { and, asc, eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { businessMembers, businesses, subscriptions, subscriptionPlans } from "@/db/schema";
import type { Business, SubscriptionPlan } from "@/db/schema";
import { getSessionUser, requireUser, type SessionUser } from "./session";

export type Role = "owner" | "manager" | "staff";

export type AuthContext = {
  user: SessionUser;
  business: Business;
  membership: { id: string; role: Role; branchId: string | null; staffId: string | null };
  plan: SubscriptionPlan | null;
  subscriptionStatus: string | null;
};

/**
 * The only place a tenant is resolved: business comes from the session's
 * membership, never from a URL/body parameter, so a member of tenant A can
 * never read or write tenant B by changing an id.
 */
export const getAuthContext = cache(async (): Promise<AuthContext | null> => {
  const user = await getSessionUser();
  if (!user) return null;
  const rows = await db
    .select({
      business: businesses,
      membership: businessMembers,
      plan: subscriptionPlans,
      subscriptionStatus: subscriptions.status,
    })
    .from(businessMembers)
    .innerJoin(businesses, eq(businesses.id, businessMembers.businessId))
    .leftJoin(
      subscriptions,
      and(eq(subscriptions.businessId, businesses.id), eq(subscriptions.status, "active")),
    )
    .leftJoin(subscriptionPlans, eq(subscriptionPlans.id, subscriptions.planId))
    .where(eq(businessMembers.userId, user.id))
    .orderBy(asc(businessMembers.createdAt))
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  return {
    user,
    business: row.business,
    membership: {
      id: row.membership.id,
      role: row.membership.role as Role,
      branchId: row.membership.branchId,
      staffId: row.membership.staffId,
    },
    plan: row.plan ?? null,
    subscriptionStatus: row.subscriptionStatus ?? null,
  };
});

export async function requireAuthContext(nextPath?: string): Promise<AuthContext> {
  const user = await requireUser(nextPath);
  const ctx = await getAuthContext();
  if (!ctx) {
    if (user.role === "super_admin") redirect("/admin");
    redirect("/onboarding");
  }
  return ctx;
}

/** Owner & manager may mutate the catalogue; staff is read-only. */
export async function requireManager(nextPath?: string): Promise<AuthContext> {
  const ctx = await requireAuthContext(nextPath);
  if (ctx.membership.role === "staff") redirect("/dashboard");
  return ctx;
}

export async function requireOwner(nextPath?: string): Promise<AuthContext> {
  const ctx = await requireAuthContext(nextPath);
  if (ctx.membership.role !== "owner") redirect("/dashboard");
  return ctx;
}

export function isReadOnly(ctx: AuthContext): boolean {
  return ctx.membership.role === "staff";
}
