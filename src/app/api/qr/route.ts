import QRCode from "qrcode";
import { NextResponse } from "next/server";
import { link } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const raw = url.searchParams.get("text");
  const path = url.searchParams.get("path");
  const target = raw ?? (path ? link(path) : null);
  if (!target || target.length > 500) {
    return NextResponse.json({ error: "invalid" }, { status: 400 });
  }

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
