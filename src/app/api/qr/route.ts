import QRCode from "qrcode";
import { NextResponse } from "next/server";
import { link } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Renders a QR code for a path on this deployment.
 *
 * Only `path` is accepted, and only a same-site absolute path: the old `text`
 * parameter let anyone turn this domain into a QR factory for an arbitrary URL
 * (a ready-made phishing artefact hosted on a trusted hostname), and an
 * unauthenticated, unbounded image generator is a cheap CPU amplifier.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const path = url.searchParams.get("path");
  if (!path || path.length > 300 || !/^\/(b|q|booking|track|display)\/[A-Za-z0-9_-]{1,80}$/.test(path)) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }
  const target = link(path);

  try {
    const png = await QRCode.toBuffer(target, {
      type: "png",
      width: 480,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#101010", light: "#ffffff" },
    });
    return new NextResponse(new Uint8Array(png), {
      headers: {
        "Content-Type": "image/png",
        "Cache-Control": "public, max-age=3600, s-maxage=86400",
      },
    });
  } catch {
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
