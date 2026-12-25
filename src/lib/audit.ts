import "server-only";
import { db } from "@/db";
import { analyticsEvents, auditLogs } from "@/db/schema";

type AuditClient = Pick<typeof db, "insert">;

export async function logAudit(
  input: {
    businessId?: string | null;
    actorUserId?: string | null;
    action: string;
    entity?: string;
    entityId?: string;
    meta?: Record<string, unknown>;
  },
  /**
   * Pass the surrounding transaction when the audit row must land with the change
   * it describes. Using the global client inside a transaction opens a second
   * connection, which can silently fail on a single-connection pool — and an audit
   * row that disappears is worse than none, because it looks like nothing happened.
   */
  client: AuditClient = db,
): Promise<void> {
  try {
    await client.insert(auditLogs).values({
      businessId: input.businessId ?? null,
      actorUserId: input.actorUserId ?? null,
      action: input.action,
      entity: input.entity ?? null,
      entityId: input.entityId ?? null,
      meta: input.meta ?? null,
    });
  } catch (error) {
    console.error("[audit] failed:", error instanceof Error ? error.message : "unknown");
  }
}

export async function trackEvent(input: {
  businessId?: string | null;
  name: string;
  path?: string;
  props?: Record<string, unknown>;
}): Promise<void> {
  try {
    await db.insert(analyticsEvents).values({
      businessId: input.businessId ?? null,
      name: input.name,
      path: input.path ?? null,
      props: input.props ?? null,
    });
  } catch {
    // analytics must never break a user flow
  }
}
