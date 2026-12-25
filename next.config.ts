import type { NextConfig } from "next";

const isVercel = Boolean(process.env.VERCEL);
const denyFraming = isVercel || process.env.DENY_FRAMING === "true";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "X-DNS-Prefetch-Control", value: "off" },
      { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      // Directives that cannot break Next's inline bootstrap: no framing, no
      // plugins, no <base> rewriting, forms only post back to this origin.
      {
        key: "Content-Security-Policy",
        value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
      },
    ];
    // DENY_FRAMING is kept as an explicit opt-out switch for embedders.
    if (denyFraming) {
      headers.push({ key: "X-Frame-Options", value: "DENY" });
    }
    if (isVercel) {
      headers.push({
        key: "Strict-Transport-Security",
        value: "max-age=63072000; includeSubDomains; preload",
      });
    }
    return [{ source: "/(.*)", headers }];
  },
};

export default nextConfig;
