import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { sendTemplateToGroup } from "@/lib/group-actions";

const sendSchema = z.object({
  group_id: z.string().uuid(),
  template_id: z.string().uuid(),
  max_recipients: z.number().int().min(1).max(100000).nullable().optional(),
  scheduled_at: z.string().datetime().nullable().optional(),
  timezone: z.string().trim().max(100).optional(),
}).strict();

/** GET ?group_id=… → how many people in the group can receive email. GET without it → recent group sends. */
export async function GET(request: NextRequest) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  const campaignId = request.nextUrl.searchParams.get("campaign_id");
  if (campaignId) {
    if (!z.string().uuid().safeParse(campaignId).success) return NextResponse.json({ error: "Invalid send." }, { status: 400 });
    const { data: campaign, error } = await context.supabase.from("campaigns")
      .select("id, name, status, recipient_count, scheduled_at, created_at, completed_at")
      .eq("workspace_id", context.workspaceId).eq("id", campaignId).maybeSingle();
    if (error || !campaign) return NextResponse.json({ error: "Send not found." }, { status: 404 });
    const buckets: Record<string, string[]> = {
      waiting: ["pending", "queued", "processing"],
      sent: ["accepted"],
      delivered: ["delivered"],
      opened: ["opened"],
      clicked: ["clicked"],
      failed: ["failed", "bounced", "blocked", "complained", "uncertain"],
      skipped: ["suppressed", "cancelled", "unsubscribed"],
    };
    const counts = Object.fromEntries(await Promise.all(Object.entries(buckets).map(async ([bucket, statuses]) => {
      const { count } = await context.supabase.from("campaign_recipients")
        .select("id", { count: "exact", head: true })
        .eq("workspace_id", context.workspaceId).eq("campaign_id", campaignId).in("status", statuses);
      return [bucket, count ?? 0] as const;
    })));
    return NextResponse.json({ data: { ...campaign, counts } });
  }

  const groupId = request.nextUrl.searchParams.get("group_id");
  if (groupId) {
    if (!z.string().uuid().safeParse(groupId).success) return NextResponse.json({ error: "Invalid group." }, { status: 400 });
    const [{ data: summary, error }, { data: limits }] = await Promise.all([
      context.supabase.rpc("group_audience_summary", { p_workspace_id: context.workspaceId, p_group_id: groupId }),
      context.supabase.from("email_limits").select("daily_limit, max_recipients_per_campaign, limits_enabled")
        .eq("workspace_id", context.workspaceId).maybeSingle(),
    ]);
    if (error) return NextResponse.json({ error: "Could not count group members. Has database migration 033 been applied?" }, { status: 500 });
    return NextResponse.json({ data: summary, limits });
  }

  const { data, error } = await context.supabase.from("campaigns")
    .select("id, name, status, subject, recipient_count, sent_count, delivered_count, failed_count, scheduled_at, created_at, completed_at")
    .eq("workspace_id", context.workspaceId)
    .eq("description", "Group send")
    .is("deleted_at", null)
    .order("created_at", { ascending: false })
    .limit(20);
  if (error) return NextResponse.json({ error: "Could not load recent sends." }, { status: 500 });
  return NextResponse.json({ data });
}

/** Sends (or schedules) a saved template to everyone in a group who can receive it. */
export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot send email." }, { status: 403 });

  const parsed = sendSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose a group and a template." }, { status: 400 });
  const result = await sendTemplateToGroup(context, parsed.data);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ data: result.data }, { status: 201 });
}
