import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("scheduled_tasks")
    .select("id, campaign_id, workflow_id, task_type, status, run_at, timezone, campaigns(name,status)")
    .eq("workspace_id", context.workspaceId).order("run_at", { ascending: true }).limit(500);
  if (error) return NextResponse.json({ error: "Could not load scheduled tasks." }, { status: 500 });
  return NextResponse.json({ data });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot schedule campaigns." }, { status: 403 });
  const parsed = z.object({
    campaign_id: z.string().uuid(),
    run_at: z.string().datetime(),
    timezone: z.string().min(1).max(100),
  }).strict().safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid schedule request." }, { status: 400 });
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: parsed.data.timezone });
  } catch {
    return NextResponse.json({ error: "Invalid IANA timezone." }, { status: 400 });
  }
  const { error } = await context.supabase.rpc("schedule_campaign", {
    p_workspace_id: context.workspaceId,
    p_campaign_id: parsed.data.campaign_id,
    p_run_at: parsed.data.run_at,
    p_timezone: parsed.data.timezone,
  });
  if (error) return NextResponse.json({ error: "Could not schedule campaign. Check that it is a draft or already scheduled." }, { status: 409 });
  return NextResponse.json({ ok: true, status: "scheduled" });
}
