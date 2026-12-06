import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasAdminAccess } from "@/lib/api-context";

const limitsSchema = z.object({
  daily_limit: z.number().int().min(0).max(1000000),
  hourly_limit: z.number().int().min(0).max(100000),
  per_minute_limit: z.number().int().min(0).max(10000),
  max_recipients_per_campaign: z.number().int().min(0).max(100000),
  per_recipient_daily_limit: z.number().int().min(0).max(1000),
  limits_enabled: z.boolean(),
  pause_when_reached: z.boolean(),
  timezone: z.string().min(1).max(100),
}).strict();

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("email_limits").select("*")
    .eq("workspace_id", context.workspaceId).maybeSingle();
  if (error) return NextResponse.json({ error: "Could not load sending limits." }, { status: 500 });
  return NextResponse.json({ data });
}

export async function PUT(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });
  const parsed = limitsSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid sending limits.", details: parsed.error.flatten() }, { status: 400 });
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: parsed.data.timezone });
  } catch {
    return NextResponse.json({ error: "Invalid IANA timezone." }, { status: 400 });
  }

  const { data, error } = await context.supabase.from("email_limits").upsert({
    workspace_id: context.workspaceId,
    ...parsed.data,
  }, { onConflict: "workspace_id" }).select("*").single();
  if (error) return NextResponse.json({ error: "Could not save sending limits." }, { status: 400 });
  await context.supabase.from("workspaces").update({ timezone: parsed.data.timezone }).eq("id", context.workspaceId);
  return NextResponse.json({ data });
}
