import { NextResponse, type NextRequest } from "next/server";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { getApiContext, hasAdminAccess, hasEditAccess } from "@/lib/api-context";

const updateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  description: z.string().max(2000).nullable().optional(),
  category: z.string().max(80).optional(),
  template_id: z.string().uuid().nullable().optional(),
  subject: z.string().max(500).optional(),
  html_body: z.string().max(500000).optional(),
  text_body: z.string().max(200000).optional(),
  sender_name: z.string().max(120).nullable().optional(),
  sender_email: z.string().email().nullable().optional(),
  reply_to_email: z.string().email().nullable().optional(),
  track_opens: z.boolean().optional(),
  track_clicks: z.boolean().optional(),
}).strict();

export async function GET(_request: NextRequest, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("campaigns").select("*")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).is("deleted_at", null).maybeSingle();
  if (error || !data) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  const { data: recipients, error: recipientError } = await context.supabase.from("campaign_recipients")
    .select("id, email, status, attempt_count, provider_message_id, error_message, sent_at, delivered_at")
    .eq("campaign_id", params.id).eq("workspace_id", context.workspaceId)
    .order("created_at", { ascending: false }).limit(500);
  if (recipientError) return NextResponse.json({ error: "Could not load campaign recipients." }, { status: 500 });
  return NextResponse.json({ data, recipients });
}

export async function PATCH(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot update campaigns." }, { status: 403 });
  const parsed = updateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    return NextResponse.json({ error: "Invalid campaign update." }, { status: 400 });
  }
  const { data: campaign } = await context.supabase.from("campaigns").select("status")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  if (campaign.status !== "draft") return NextResponse.json({ error: "Only draft campaigns can be edited." }, { status: 409 });

  const values = {
    ...parsed.data,
    ...(parsed.data.html_body !== undefined ? { html_body: sanitizeHtml(parsed.data.html_body) } : {}),
  };
  const { data, error } = await context.supabase.from("campaigns").update(values)
    .eq("id", params.id).eq("workspace_id", context.workspaceId).select("*").single();
  if (error) return NextResponse.json({ error: "Could not update campaign." }, { status: 400 });
  return NextResponse.json({ data });
}

export async function DELETE(_request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Workspace admin role required." }, { status: 403 });
  const { data: campaign } = await context.supabase.from("campaigns").select("status")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (!campaign) return NextResponse.json({ error: "Campaign not found." }, { status: 404 });
  if (campaign.status !== "draft") return NextResponse.json({ error: "Only draft campaigns can be deleted." }, { status: 409 });
  const { error } = await context.supabase.from("campaigns").update({ deleted_at: new Date().toISOString() })
    .eq("id", params.id).eq("workspace_id", context.workspaceId);
  if (error) return NextResponse.json({ error: "Could not archive campaign." }, { status: 400 });
  return NextResponse.json({ ok: true });
}
