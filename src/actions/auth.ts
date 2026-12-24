"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { and, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  auditLogs,
  authTokens,
  branches,
  businessMembers,
  businesses,
  subscriptionPlans,
  subscriptions,
  users,
} from "@/db/schema";
import { createSession, destroySession, SESSION_COOKIE } from "@/lib/session";
import { hashPassword, newToken, sha256, slugify, verifyPassword } from "@/lib/security";
import { clientKey, rateLimit } from "@/lib/rate-limit";
import { link } from "@/lib/env";
import { deliverPending, emailDeliveryEnabled, queueNotification } from "@/lib/notify";
import { logAudit } from "@/lib/audit";
import { initialisePlatform } from "@/lib/boot";
import { resolveLocale } from "@/lib/locale";
import { loginDestination } from "@/lib/redirects";

export type AuthState = {
  error?: string;
  ok?: boolean;
  info?: string;
  /** Only in non-production when no email provider is configured. */
  devLink?: string;
};

const emailSchema = z.string().trim().toLowerCase().email().max(180);
const passwordSchema = z.string().min(10).max(200);
const nameSchema = z.string().trim().min(2).max(120);

async function sendAuthEmail(opts: {
  userId: string;
  to: string;
  template: "verify_email" | "password_reset";
  subject: string;
  body: string;
}): Promise<string | undefined> {
  const token = newToken(32);
  await db.insert(authTokens).values({
    userId: opts.userId,
    kind: opts.template === "verify_email" ? "verify_email" : "reset_password",
    tokenHash: sha256(token),
    expiresAt: new Date(Date.now() + (opts.template === "verify_email" ? 48 : 2) * 60 * 60 * 1000),
  });
  const path = opts.template === "verify_email" ? `/verify-email/${token}` : `/reset-password/${token}`;
  await queueNotification({
    channel: "email",
    template: opts.template,
    to: opts.to,
    subject: opts.subject,
    body: `${opts.body}\n\n${link(path)}`,
    dedupeKey: `${opts.template}:${opts.userId}:${Date.now()}`,
  });
  if (emailDeliveryEnabled()) {
    // Auth mail must not wait for the daily cron — send it while the user waits.
    await deliverPending(5, { channel: "email" }).catch(() => undefined);
  } else if (process.env.NODE_ENV !== "production") {
    return link(path);
  }
  return undefined;
}

export async function registerAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const locale = await resolveLocale();
  const limit = rateLimit(await clientKey("register"), 6, 60);
  if (!limit.ok) return { error: "rate" };

  const parsed = z
    .object({
      name: nameSchema,
      email: emailSchema,
      password: passwordSchema,
      confirm: z.string(),
      businessName: z.string().trim().min(2).max(120),
      category: z.string().trim().max(40).optional(),
      locale: z.enum(["en", "ar"]).optional(),
    })
    .safeParse({
      name: formData.get("name"),
      email: formData.get("email"),
      password: formData.get("password"),
      confirm: formData.get("confirm"),
      businessName: formData.get("businessName"),
      category: formData.get("category") ?? undefined,
      locale: formData.get("locale") ?? undefined,
    });

  if (!parsed.success) return { error: "invalid" };
  if (parsed.data.password !== parsed.data.confirm) return { error: "mismatch" };

  const email = parsed.data.email;
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  if (existing[0]) return { error: "exists" };

  await initialisePlatform().catch(() => undefined);

  const passwordHash = await hashPassword(parsed.data.password);
  let userId: string;
  try {
    const [user] = await db
      .insert(users)
      .values({
        email,
        name: parsed.data.name,
        passwordHash,
        locale: parsed.data.locale ?? locale,
      })
      .returning({ id: users.id });
    userId = user.id;
  } catch {
    return { error: "exists" };
  }

  // Business + first branch + free plan
  const baseSlug = slugify(parsed.data.businessName);
  let slug = baseSlug;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const taken = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, slug)).limit(1);
    if (!taken[0]) break;
    slug = `${baseSlug}-${Math.random().toString(36).slice(2, 5)}`;
  }

  const [business] = await db
    .insert(businesses)
    .values({
      name: parsed.data.businessName,
      slug,
      category: parsed.data.category ?? "barbershop",
      email,
      timezone: "Africa/Cairo",
      currency: "EGP",
      locale,
    })
    .returning({ id: businesses.id, name: businesses.name });

  await db.insert(businessMembers).values({ businessId: business.id, userId, role: "owner" });
  await db.insert(branches).values({
    businessId: business.id,
    name: locale === "ar" ? "الفرع الرئيسي" : "Main branch",
    timezone: "Africa/Cairo",
  });

  const [freePlan] = await db
    .select({ id: subscriptionPlans.id })
    .from(subscriptionPlans)
    .where(eq(subscriptionPlans.code, "free"))
    .limit(1);
  if (freePlan) {
    await db.insert(subscriptions).values({
      businessId: business.id,
      planId: freePlan.id,
      status: "active",
      interval: "monthly",
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    });
  }

  await logAudit({ businessId: business.id, actorUserId: userId, action: "business.created", entity: "business", entityId: business.id });

  const devLink = await sendAuthEmail({
    userId,
    to: email,
    template: "verify_email",
    subject: locale === "ar" ? "أكّد بريدك في نوبتي" : "Verify your NOBTY email",
    body:
      locale === "ar"
        ? `أهلًا ${parsed.data.name}، أكّد بريدك لتفعيل حسابك:`
        : `Hi ${parsed.data.name}, confirm your email to finish setting up:`,
  }).catch(() => undefined);

  await createSession(userId);
  void devLink;
  redirect("/dashboard?welcome=1");
}

export async function loginAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const limit = rateLimit(await clientKey("login"), 10, 60);
  if (!limit.ok) return { error: "rate" };

  const parsed = z
    .object({ email: emailSchema, password: z.string().min(1).max(200) })
    .safeParse({ email: formData.get("email"), password: formData.get("password") });
  if (!parsed.success) return { error: "invalid" };

  // The in-memory limiter is per instance; a distributed guessing attack has to be
  // stopped with shared state, so repeated failures for one address are counted in
  // the audit log and locked out for a while.
  const lockoutSince = new Date(Date.now() - 15 * 60_000);
  const [{ count: recentFailures }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, "auth.login_failed"),
        sql`${auditLogs.meta} ->> 'email' = ${parsed.data.email}`,
        gte(auditLogs.createdAt, lockoutSince),
      ),
    );
  if (Number(recentFailures) >= 10) return { error: "rate" };

  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash, role: users.role })
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.data.email}`)
    .limit(1);

  // Always run a hash comparison so timing does not reveal whether the account exists.
  const placeholder = "scrypt$00000000000000000000000000000000$" + "0".repeat(128);
  const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? placeholder);
  if (!user || !valid) {
    await logAudit({
      actorUserId: user?.id ?? null,
      action: "auth.login_failed",
      entity: "user",
      meta: { email: parsed.data.email },
    });
    return { error: "invalid" };
  }

  await createSession(user.id);
  await logAudit({ actorUserId: user.id, action: "auth.login" });

  // Owners land on their dashboard, platform admins on /admin, and an account
  // without a business on onboarding — unless a meaningful `next` was asked for.
  const [membership] = await db
    .select({ id: businessMembers.id })
    .from(businessMembers)
    .where(eq(businessMembers.userId, user.id))
    .limit(1);

  redirect(loginDestination({ role: user.role, hasBusiness: Boolean(membership) }, formData.get("next")));
}

export async function logoutAction(): Promise<void> {
  await destroySession();
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

export async function requestPasswordResetAction(
  _prev: AuthState,
  formData: FormData,
): Promise<AuthState> {
  const limit = rateLimit(await clientKey("reset"), 5, 60);
  if (!limit.ok) return { error: "rate" };

  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) return { error: "invalid" };

  const [user] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.data}`)
    .limit(1);

  if (!user) {
    // Same response either way: no account enumeration.
    return { ok: true, info: "sent" };
  }

  const devLink = await sendAuthEmail({
    userId: user.id,
    to: parsed.data,
    template: "password_reset",
    subject: "Reset your NOBTY password",
    body: `Hi ${user.name}, use the link below to choose a new password. It expires in 2 hours.`,
  }).catch(() => undefined);

  return { ok: true, info: "sent", devLink };
}

export async function resetPasswordAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const parsed = z
    .object({
      token: z.string().min(10).max(200),
      password: passwordSchema,
      confirm: z.string(),
    })
    .safeParse({
      token: formData.get("token"),
      password: formData.get("password"),
      confirm: formData.get("confirm"),
    });
  if (!parsed.success) return { error: "invalid" };
  if (parsed.data.password !== parsed.data.confirm) return { error: "mismatch" };

  const [record] = await db
    .select({ id: authTokens.id, userId: authTokens.userId })
    .from(authTokens)
    .where(
      and(
        eq(authTokens.tokenHash, sha256(parsed.data.token)),
        eq(authTokens.kind, "reset_password"),
        isNull(authTokens.usedAt),
        gt(authTokens.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!record) return { error: "expired" };

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: await hashPassword(parsed.data.password), updatedAt: new Date() })
      .where(eq(users.id, record.userId));
    await tx.update(authTokens).set({ usedAt: new Date() }).where(eq(authTokens.id, record.id));
    await tx.execute(sql`delete from sessions where user_id = ${record.userId}`);
  });

  await logAudit({ actorUserId: record.userId, action: "auth.password_reset" });
  redirect("/login?reset=1");
}

export async function resendVerificationAction(): Promise<void> {
  const jar = await cookies();
  if (!jar.get(SESSION_COOKIE)) redirect("/login");
  const { getSessionUser } = await import("@/lib/session");
  const user = await getSessionUser();
  if (!user || user.emailVerifiedAt) redirect("/dashboard");
  // Each call sends mail; without a cap a signed-in user can burn the SMTP quota.
  const limit = rateLimit(`resend-verify:${user.id}`, 3, 10 * 60);
  if (!limit.ok) redirect("/dashboard?verification=throttled");
  await sendAuthEmail({
    userId: user.id,
    to: user.email,
    template: "verify_email",
    subject: "Verify your NOBTY email",
    body: `Hi ${user.name}, here is a fresh verification link.`,
  }).catch(() => undefined);
  redirect("/dashboard?verification=sent");
}

export async function changePasswordAction(_prev: AuthState, formData: FormData): Promise<AuthState> {
  const { getSessionUser } = await import("@/lib/session");
  const user = await getSessionUser();
  if (!user) return { error: "invalid" };

  const limit = rateLimit(`change-password:${user.id}`, 5, 60);
  if (!limit.ok) return { error: "rate" };

  const current = String(formData.get("current") ?? "");
  const next = passwordSchema.safeParse(formData.get("password"));
  if (!next.success) return { error: "weak" };
  if (String(formData.get("confirm") ?? "") !== next.data) return { error: "mismatch" };

  const [row] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, user.id)).limit(1);
  if (!row || !(await verifyPassword(current, row.passwordHash))) return { error: "invalid" };

  await db.transaction(async (tx) => {
    await tx
      .update(users)
      .set({ passwordHash: await hashPassword(next.data), updatedAt: new Date() })
      .where(eq(users.id, user.id));
    // Sign every other device out; the current session survives.
    const jar = await cookies();
    const token = jar.get(SESSION_COOKIE)?.value;
    await tx.execute(
      token
        ? sql`delete from sessions where user_id = ${user.id} and token_hash <> ${sha256(token)}`
        : sql`delete from sessions where user_id = ${user.id}`,
    );
  });
  await logAudit({ actorUserId: user.id, action: "auth.password_changed" });
  return { ok: true };
}
