import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json({
    error: "This endpoint does not process email. Run the persistent worker with `npm run worker`.",
  }, { status: 410 });
}
