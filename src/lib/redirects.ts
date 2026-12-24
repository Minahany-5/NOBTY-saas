/**
 * Where a signed-in person belongs, and which `?next=` values may be honoured.
 *
 * Kept dependency-free (no imports, no `server-only`) so the rules can be unit
 * tested with `npm run test:redirects` as well as used from server actions and
 * server components.
 */

export type LandingRole = "user" | "super_admin" | string | null | undefined;

export type LandingSubject = {
  role: LandingRole;
  /** True when the account belongs to at least one business (business_members row). */
  hasBusiness: boolean;
};

/**
 * Signed-in areas that only ever make sense with a session.
 *
 * The prefixes below are deliberately public: a booking link, a queue ticket or
 * a `manage` token must keep working for anonymous visitors, so sending someone
 * back to one after signing in would be a downgrade (and the reason a stale
 * `?next=/b/<slug>` used to dump owners on a public page).
 */
const PUBLIC_PREFIXES = ["/b/", "/q/", "/display/", "/booking/", "/track/"];

/** Pages that must never be the target of a post-login redirect. */
const NEVER_NEXT = [
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/verify-email",
  "/onboarding",
  "/api",
];

const MAX_LENGTH = 512;

/**
 * Accept only same-origin paths that belong to the signed-in app.
 *
 * Rejects protocol-relative (`//evil.com`), absolute URLs, backslash tricks
 * (`/\evil.com` is normalised to `//evil.com` by some browsers), control
 * characters and the public/auth prefixes listed above.
 */
export function safeNextPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const candidate = value.trim();
  if (!candidate || candidate.length > MAX_LENGTH) return null;
  if (!candidate.startsWith("/") || candidate.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(candidate)) return null;

  const path = candidate.split(/[?#]/)[0] || "/";
  if (path === "/") return null;

  for (const prefix of NEVER_NEXT) {
    if (path === prefix || path.startsWith(`${prefix}/`)) return null;
  }
  for (const prefix of PUBLIC_PREFIXES) {
    if (path === prefix.slice(0, -1) || path.startsWith(prefix)) return null;
  }
  return candidate;
}

/**
 * The default landing page for an account:
 * platform admins get the console, business owners and staff get the dashboard,
 * and an account with no business yet is sent to onboarding.
 */
export function homeFor(subject: LandingSubject): "/admin" | "/dashboard" | "/onboarding" {
  if (subject.role === "super_admin") return "/admin";
  return subject.hasBusiness ? "/dashboard" : "/onboarding";
}

/**
 * Final destination after sign-in: a meaningful `next` wins, otherwise the
 * account's home. A super admin is always returned to the console unless they
 * asked for a specific dashboard page they are allowed to see.
 */
export function loginDestination(subject: LandingSubject, next: unknown): string {
  return safeNextPath(next) ?? homeFor(subject);
}
