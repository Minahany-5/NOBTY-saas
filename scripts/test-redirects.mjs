#!/usr/bin/env node
/**
 * Unit checks for the post-login redirect rules.
 *
 * Runs the real module (Node strips the TypeScript types) so the tests cannot
 * drift from the code that ships:
 *
 *   npm run test:redirects
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");

const { safeNextPath, homeFor, loginDestination } = await import(
  new URL("../src/lib/redirects.ts", import.meta.url).href
);

let failures = 0;
const check = (name, actual, expected) => {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
};

/* ---------------------------------- next= --------------------------------- */

check("keeps a dashboard path", safeNextPath("/dashboard"), "/dashboard");
check("keeps a nested dashboard path", safeNextPath("/dashboard/appointments"), "/dashboard/appointments");
check("keeps query strings", safeNextPath("/dashboard?welcome=1"), "/dashboard?welcome=1");
check("trims surrounding spaces", safeNextPath("  /dashboard/queue  "), "/dashboard/queue");

check("rejects the demo booking page", safeNextPath("/b/the-cut"), null);
check("rejects any public booking page", safeNextPath("/b/any-slug"), null);
check("rejects the public queue", safeNextPath("/q/the-cut"), null);
check("rejects the queue display", safeNextPath("/display/the-cut"), null);
check("rejects a manage-booking link", safeNextPath("/booking/abc123"), null);
check("rejects ticket tracking", safeNextPath("/track/abc123"), null);

check("rejects auth pages", safeNextPath("/login"), null);
check("rejects register", safeNextPath("/register"), null);
check("keeps onboarding (a user without a business was heading there)", safeNextPath("/onboarding"), "/onboarding");
check("rejects API routes", safeNextPath("/api/cron/notifications"), null);

check("rejects absolute URLs", safeNextPath("https://evil.example/b/x"), null);
check("rejects protocol-relative URLs", safeNextPath("//evil.example"), null);
check("rejects backslash tricks", safeNextPath("/\\evil.example"), null);
check("rejects control characters", safeNextPath("/dashboard\u0000evil"), null);
check("rejects the root path", safeNextPath("/"), null);
check("rejects empty input", safeNextPath(""), null);
check("rejects missing input", safeNextPath(undefined), null);
check("rejects non-strings", safeNextPath(42), null);
check("rejects overly long paths", safeNextPath("/" + "a".repeat(600)), null);

/* --------------------------------- landing -------------------------------- */

check("owner lands on the dashboard", homeFor({ role: "user", hasBusiness: true }), "/dashboard");
check("staff lands on the dashboard", homeFor({ role: "user", hasBusiness: true }), "/dashboard");
check("account without a business lands on onboarding", homeFor({ role: "user", hasBusiness: false }), "/onboarding");
check("platform admin lands on the console", homeFor({ role: "super_admin", hasBusiness: true }), "/admin");
check("platform admin without a business still lands on the console", homeFor({ role: "super_admin", hasBusiness: false }), "/admin");

/* ------------------------------ destinations ------------------------------ */

const owner = { role: "user", hasBusiness: true };
const admin = { role: "super_admin", hasBusiness: false };
const fresh = { role: "user", hasBusiness: false };

check("owner without next goes to the dashboard", loginDestination(owner, null), "/dashboard");
check("owner is not sent to a booking page", loginDestination(owner, "/b/the-cut"), "/dashboard");
check("owner keeps a deep dashboard link", loginDestination(owner, "/dashboard/appointments"), "/dashboard/appointments");
check("admin lands on the console", loginDestination(admin, null), "/admin");
check("admin ignores a public booking link", loginDestination(admin, "/b/the-cut"), "/admin");
check("new account lands on onboarding", loginDestination(fresh, null), "/onboarding");
check("new account keeps an explicit onboarding next", loginDestination(fresh, "/onboarding"), "/onboarding");
check("new account ignores a public booking link", loginDestination(fresh, "/b/the-cut"), "/onboarding");

/* ---------------------------- source guardrails --------------------------- */

const authSources = ["src/actions/auth.ts", "src/lib/session.ts", "src/app/(auth)/login/page.tsx", "src/app/(auth)/register/page.tsx"];
for (const file of authSources) {
  const text = readFileSync(resolve(root, file), "utf8");
  check(`${file} has no hardcoded business slug`, /\/b\//.test(text), false);
  check(`${file} has no hardcoded demo slug`, text.includes("the-cut"), false);
}

const landing = readFileSync(resolve(root, "src/app/page.tsx"), "utf8");
check("landing page only links the demo tenant through demoBusinessSlug()", landing.includes("/b/the-cut"), false);
check("landing page resolves the demo tenant at runtime", landing.includes("demoBusinessSlug()"), true);

console.log(`\n${failures === 0 ? "all checks passed" : `${failures} check(s) failed`}`);
process.exit(failures === 0 ? 0 : 1);
