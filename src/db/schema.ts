import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/* -------------------------------------------------------------------------- */
/* Identity                                                                   */
/* -------------------------------------------------------------------------- */

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    phone: text("phone"),
    role: text("role").notNull().default("user"),
    locale: text("locale").notNull().default("en"),
    emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("users_email_key").on(sql`lower(${t.email})`),
    check("users_role_check", sql`${t.role} in ('user','super_admin')`),
    check("users_locale_check", sql`${t.locale} in ('en','ar')`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    ip: text("ip"),
    userAgent: text("user_agent"),
  },
  (t) => [uniqueIndex("sessions_token_hash_key").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

export const authTokens = pgTable(
  "auth_tokens",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(),
    tokenHash: text("token_hash").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    usedAt: timestamp("used_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("auth_tokens_hash_key").on(t.tokenHash),
    index("auth_tokens_user_kind_idx").on(t.userId, t.kind),
    check("auth_tokens_kind_check", sql`${t.kind} in ('verify_email','reset_password')`),
  ],
);

/* -------------------------------------------------------------------------- */
/* Tenants                                                                    */
/* -------------------------------------------------------------------------- */

export const businesses = pgTable(
  "businesses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    category: text("category").notNull().default("barbershop"),
    description: text("description"),
    phone: text("phone"),
    email: text("email"),
    address: text("address"),
    city: text("city"),
    country: text("country").notNull().default("EG"),
    timezone: text("timezone").notNull().default("Africa/Cairo"),
    currency: text("currency").notNull().default("EGP"),
    locale: text("locale").notNull().default("ar"),
    brandColor: text("brand_color").notNull().default("#0f766e"),
    logoUrl: text("logo_url"),
    bookingEnabled: boolean("booking_enabled").notNull().default(true),
    queueEnabled: boolean("queue_enabled").notNull().default(true),
    cancellationWindowMinutes: integer("cancellation_window_minutes").notNull().default(120),
    slotIntervalMinutes: integer("slot_interval_minutes").notNull().default(15),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("businesses_slug_key").on(t.slug),
    check("businesses_locale_check", sql`${t.locale} in ('en','ar')`),
    check("businesses_slot_check", sql`${t.slotIntervalMinutes} between 5 and 120`),
  ],
);

export const businessMembers = pgTable(
  "business_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("owner"),
    branchId: uuid("branch_id"),
    staffId: uuid("staff_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("business_members_business_user_key").on(t.businessId, t.userId),
    index("business_members_user_idx").on(t.userId),
    check("business_members_role_check", sql`${t.role} in ('owner','manager','staff')`),
  ],
);

export const branches = pgTable(
  "branches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    address: text("address"),
    city: text("city"),
    phone: text("phone"),
    timezone: text("timezone").notNull().default("Africa/Cairo"),
    openTime: text("open_time").notNull().default("10:00"),
    closeTime: text("close_time").notNull().default("22:00"),
    workingDays: integer("working_days").array().notNull().default(sql`'{1,2,3,4,5,6}'::integer[]`),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("branches_business_idx").on(t.businessId)],
);

export const staff = pgTable(
  "staff",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    title: text("title"),
    phone: text("phone"),
    email: text("email"),
    color: text("color").notNull().default("#0f766e"),
    commissionPercent: numeric("commission_percent", { precision: 5, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("staff_business_idx").on(t.businessId), index("staff_branch_idx").on(t.branchId)],
);

export const services = pgTable(
  "services",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    nameAr: text("name_ar"),
    description: text("description"),
    category: text("category"),
    durationMinutes: integer("duration_minutes").notNull().default(30),
    bufferMinutes: integer("buffer_minutes").notNull().default(0),
    price: numeric("price", { precision: 10, scale: 2 }).notNull().default("0"),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("services_business_idx").on(t.businessId),
    check("services_duration_check", sql`${t.durationMinutes} between 5 and 480`),
    check("services_price_check", sql`${t.price} >= 0`),
  ],
);

export const staffServices = pgTable(
  "staff_services",
  {
    staffId: uuid("staff_id")
      .notNull()
      .references(() => staff.id, { onDelete: "cascade" }),
    serviceId: uuid("service_id")
      .notNull()
      .references(() => services.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.staffId, t.serviceId] })],
);

/* -------------------------------------------------------------------------- */
/* Customers & bookings                                                       */
/* -------------------------------------------------------------------------- */

export const customers = pgTable(
  "customers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    email: text("email"),
    notes: text("notes"),
    loyaltyPoints: integer("loyalty_points").notNull().default(0),
    visits: integer("visits").notNull().default(0),
    totalSpent: numeric("total_spent", { precision: 12, scale: 2 }).notNull().default("0"),
    lastVisitAt: timestamp("last_visit_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("customers_business_phone_key").on(t.businessId, t.phone),
    index("customers_business_idx").on(t.businessId),
  ],
);

export const appointments = pgTable(
  "appointments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("confirmed"),
    source: text("source").notNull().default("dashboard"),
    price: numeric("price", { precision: 10, scale: 2 }).notNull().default("0"),
    notes: text("notes"),
    manageToken: text("manage_token").notNull(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("appointments_manage_token_key").on(t.manageToken),
    index("appointments_business_start_idx").on(t.businessId, t.startsAt),
    index("appointments_staff_start_idx").on(t.staffId, t.startsAt),
    index("appointments_customer_idx").on(t.customerId),
    check(
      "appointments_status_check",
      sql`${t.status} in ('pending','confirmed','completed','cancelled','no_show')`,
    ),
    check("appointments_range_check", sql`${t.endsAt} > ${t.startsAt}`),
    check("appointments_source_check", sql`${t.source} in ('online','dashboard','walkin')`),
  ],
);

export const queueEntries = pgTable(
  "queue_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id, { onDelete: "cascade" }),
    staffId: uuid("staff_id").references(() => staff.id, { onDelete: "set null" }),
    serviceId: uuid("service_id").references(() => services.id, { onDelete: "set null" }),
    ticketNumber: integer("ticket_number").notNull(),
    token: text("token").notNull(),
    status: text("status").notNull().default("waiting"),
    position: integer("position").notNull().default(0),
    estimatedWaitMinutes: integer("estimated_wait_minutes").notNull().default(0),
    source: text("source").notNull().default("qr"),
    /** Price/duration snapshot taken when the ticket is created, so later edits
     *  to the service never rewrite historical revenue. */
    price: numeric("price", { precision: 10, scale: 2 }),
    durationMinutes: integer("duration_minutes"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    calledAt: timestamp("called_at", { withTimezone: true }),
    lastCalledAt: timestamp("last_called_at", { withTimezone: true }),
    calledCount: integer("called_count").notNull().default(0),
    requeuedFromId: uuid("requeued_from_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("queue_entries_token_key").on(t.token),
    index("queue_entries_business_status_idx").on(t.businessId, t.status),
    check(
      "queue_entries_status_check",
      sql`${t.status} in ('waiting','called','serving','done','no_show','cancelled')`,
    ),
  ],
);

/* -------------------------------------------------------------------------- */
/* Operational plumbing                                                       */
/* -------------------------------------------------------------------------- */

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    channel: text("channel").notNull().default("email"),
    template: text("template").notNull(),
    toAddress: text("to_address").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    status: text("status").notNull().default("queued"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    dedupeKey: text("dedupe_key"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("notifications_due_idx").on(t.status, t.nextAttemptAt),
    index("notifications_business_idx").on(t.businessId, t.createdAt),
    uniqueIndex("notifications_dedupe_key").on(t.dedupeKey),
    check("notifications_channel_check", sql`${t.channel} in ('email','whatsapp','sms')`),
    check("notifications_status_check", sql`${t.status} in ('queued','sent','skipped','failed')`),
  ],
);

export const analyticsEvents = pgTable(
  "analytics_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    path: text("path"),
    props: jsonb("props").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("analytics_events_business_name_idx").on(t.businessId, t.name, t.createdAt)],
);

/**
 * Every operational change to a ticket, appended and never rewritten: who called
 * it, who completed it, why it was reopened. This is the record a manager reads
 * after "the screen did something strange".
 */
export const queueEvents = pgTable(
  "queue_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    queueEntryId: uuid("queue_entry_id").references(() => queueEntries.id, { onDelete: "cascade" }),
    action: text("action").notNull(),
    fromStatus: text("from_status"),
    toStatus: text("to_status"),
    reason: text("reason"),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("queue_events_business_idx").on(t.businessId, t.createdAt),
    index("queue_events_entry_idx").on(t.queueEntryId, t.createdAt),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id").references(() => businesses.id, { onDelete: "cascade" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entity: text("entity"),
    entityId: text("entity_id"),
    meta: jsonb("meta").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_logs_business_idx").on(t.businessId, t.createdAt)],
);

/* -------------------------------------------------------------------------- */
/* Billing                                                                    */
/* -------------------------------------------------------------------------- */

export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    nameAr: text("name_ar"),
    description: text("description"),
    priceMonthly: numeric("price_monthly", { precision: 10, scale: 2 }).notNull().default("0"),
    priceYearly: numeric("price_yearly", { precision: 10, scale: 2 }).notNull().default("0"),
    currency: text("currency").notNull().default("EGP"),
    maxBranches: integer("max_branches").notNull().default(1),
    maxStaff: integer("max_staff").notNull().default(3),
    features: jsonb("features").$type<string[]>().notNull().default([]),
    isActive: boolean("is_active").notNull().default(true),
    sort: integer("sort").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("subscription_plans_code_key").on(t.code)],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: "restrict" }),
    status: text("status").notNull().default("trialing"),
    interval: text("interval").notNull().default("monthly"),
    currentPeriodStart: timestamp("current_period_start", { withTimezone: true }).notNull().defaultNow(),
    currentPeriodEnd: timestamp("current_period_end", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("subscriptions_business_idx").on(t.businessId),
    check("subscriptions_status_check", sql`${t.status} in ('trialing','active','past_due','cancelled')`),
    check("subscriptions_interval_check", sql`${t.interval} in ('monthly','yearly')`),
  ],
);

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, { onDelete: "set null" }),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id, { onDelete: "restrict" }),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    currency: text("currency").notNull().default("EGP"),
    method: text("method").notNull().default("instapay"),
    reference: text("reference").notNull(),
    proofUrl: text("proof_url"),
    interval: text("interval").notNull().default("monthly"),
    status: text("status").notNull().default("pending"),
    submittedBy: uuid("submitted_by").references(() => users.id, { onDelete: "set null" }),
    reviewedBy: uuid("reviewed_by").references(() => users.id, { onDelete: "set null" }),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("payments_status_idx").on(t.status, t.createdAt),
    index("payments_business_idx").on(t.businessId),
    check("payments_method_check", sql`${t.method} in ('instapay','wallet','bank')`),
    check("payments_status_check", sql`${t.status} in ('pending','approved','rejected')`),
    check("payments_interval_check", sql`${t.interval} in ('monthly','yearly')`),
  ],
);

/**
 * Customer money, appended and never rewritten. `kind` says what the row is, so a
 * discount and a refund and a correction are distinguishable forever; `amount` is
 * always positive and the sign comes from the kind. `expectedAmount` holds what was
 * quoted, which is what lets reports separate "should have collected" from
 * "collected".
 */
export const servicePayments = pgTable(
  "service_payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    appointmentId: uuid("appointment_id").references(() => appointments.id, { onDelete: "set null" }),
    queueEntryId: uuid("queue_entry_id").references(() => queueEntries.id, { onDelete: "set null" }),
    customerId: uuid("customer_id").references(() => customers.id, { onDelete: "set null" }),
    kind: text("kind").notNull(),
    method: text("method").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(),
    expectedAmount: numeric("expected_amount", { precision: 10, scale: 2 }),
    currency: text("currency").notNull().default("EGP"),
    status: text("status").notNull().default("recorded"),
    note: text("note"),
    recordedBy: uuid("recorded_by").references(() => users.id, { onDelete: "set null" }),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
  },
  (t) => [
    index("service_payments_business_time_idx").on(t.businessId, t.recordedAt),
    index("service_payments_branch_time_idx").on(t.branchId, t.recordedAt),
    index("service_payments_appointment_idx").on(t.appointmentId),
    index("service_payments_queue_idx").on(t.queueEntryId),
    check("service_payments_kind_check", sql`${t.kind} in ('charge','refund','adjustment','surcharge')`),
    check("service_payments_method_check", sql`${t.method} in ('cash','card','instapay','wallet','other')`),
    check("service_payments_status_check", sql`${t.status} in ('recorded','voided')`),
    check("service_payments_amount_check", sql`${t.amount} > 0`),
  ],
);

export const cashReconciliations = pgTable(
  "cash_reconciliations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    businessId: uuid("business_id")
      .notNull()
      .references(() => businesses.id, { onDelete: "cascade" }),
    branchId: uuid("branch_id").references(() => branches.id, { onDelete: "set null" }),
    /** Local business day this drawer belongs to (YYYY-MM-DD in the branch zone). */
    day: text("day").notNull(),
    currency: text("currency").notNull().default("EGP"),
    expectedCash: numeric("expected_cash", { precision: 10, scale: 2 }).notNull(),
    countedCash: numeric("counted_cash", { precision: 10, scale: 2 }).notNull(),
    difference: numeric("difference", { precision: 10, scale: 2 }).notNull(),
    byMethod: jsonb("by_method").$type<Record<string, number>>(),
    note: text("note"),
    closedBy: uuid("closed_by").references(() => users.id, { onDelete: "set null" }),
    closedAt: timestamp("closed_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("cash_reconciliations_business_day_idx").on(t.businessId, t.day),
    index("cash_reconciliations_branch_day_idx").on(t.branchId, t.day),
  ],
);

export const platformSettings = pgTable("platform_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type User = typeof users.$inferSelect;
export type Business = typeof businesses.$inferSelect;
export type BusinessMember = typeof businessMembers.$inferSelect;
export type Branch = typeof branches.$inferSelect;
export type Staff = typeof staff.$inferSelect;
export type Service = typeof services.$inferSelect;
export type Customer = typeof customers.$inferSelect;
export type Appointment = typeof appointments.$inferSelect;
export type QueueEntry = typeof queueEntries.$inferSelect;
export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type Payment = typeof payments.$inferSelect;
