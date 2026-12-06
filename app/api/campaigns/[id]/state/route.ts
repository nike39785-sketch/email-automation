import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot change campaign state." }, { status: 403 });
  const parsed = z.object({ action: z.enum(["pause", "resume", "cancel"]) }).safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid campaign action." }, { status: 400 });
  const { data, error } = await context.supabase.rpc("set_campaign_state", {
    p_workspace_id: context.workspaceId,
    p_campaign_id: params.id,
    p_action: parsed.data.action,
  });
  if (error) return NextResponse.json({ error: "Campaign action is not valid for its current state." }, { status: 409 });
  return NextResponse.json({ ok: true, status: data });
}
