import "server-only";

/**
 * The optional showcase tenant used by the marketing page and the preview
 * login. It only exists when demo data was seeded (`SEED_DEMO_DATA=true`), so
 * production links never point at a tenant that is not there.
 */
export const DEMO_BUSINESS_SLUG = "the-cut";

export function demoBusinessSlug(): string | null {
  return process.env.SEED_DEMO_DATA === "true" ? DEMO_BUSINESS_SLUG : null;
}
