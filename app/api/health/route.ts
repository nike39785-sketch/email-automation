import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "qordic-email-automation",
    status: "healthy",
    timestamp: new Date().toISOString(),
  });
}
