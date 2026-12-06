import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Contact group not found." }, { status: 404 });
  const url = new URL(request.url);
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 50, 1), 200);
  const offset = Math.max(Number(url.searchParams.get("offset")) || 0, 0);
  const search = (url.searchParams.get("search") || "").slice(0, 120);
  const [{ data: page, error: pageError }, { data: summary, error: summaryError }] = await Promise.all([
    context.supabase.rpc("group_members_page", {
      p_workspace_id: context.workspaceId,
      p_group_id: params.id,
      p_search: search,
      p_limit: limit,
      p_offset: offset,
    }),
    context.supabase.rpc("group_audience_summary", { p_workspace_id: context.workspaceId, p_group_id: params.id }),
  ]);
  if (pageError || summaryError) {
    console.error("Contact group member lookup failed:", (pageError || summaryError)?.code || "DATABASE_ERROR");
    return NextResponse.json({ error: "Could not load group members. Has database migration 033 been applied?" }, { status: 500 });
  }
  return NextResponse.json({ data: page?.rows ?? [], total: page?.total ?? 0, summary, limit, offset });
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot edit group membership." }, { status: 403 });
  const parsed = z.object({ contact_ids: z.array(z.string().uuid()).min(1).max(500) }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid contact selection." }, { status: 400 });
  if (new Set(parsed.data.contact_ids).size !== parsed.data.contact_ids.length) {
    return NextResponse.json({ error: "Remove duplicate contacts from the selection." }, { status: 400 });
  }
  const { data: group, error: groupError } = await context.supabase.from("contact_groups").select("id")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (groupError) return NextResponse.json({ error: "Could not verify contact group." }, { status: 500 });
  if (!group) return NextResponse.json({ error: "Contact group not found." }, { status: 404 });
  const { data: contacts, error: contactsError } = await context.supabase.from("contacts").select("id")
    .eq("workspace_id", context.workspaceId).in("id", parsed.data.contact_ids).is("deleted_at", null);
  if (contactsError) return NextResponse.json({ error: "Could not validate contacts." }, { status: 500 });
  const validIds = new Set((contacts ?? []).map((contact) => contact.id));
  if (validIds.size !== new Set(parsed.data.contact_ids).size) {
    return NextResponse.json({ error: "One or more selected contacts are outside this workspace or archived." }, { status: 400 });
  }
  const { error } = await context.supabase.from("contact_group_members").upsert(
    parsed.data.contact_ids.map((contactId) => ({ workspace_id: context.workspaceId, group_id: params.id, contact_id: contactId })),
    { onConflict: "group_id,contact_id", ignoreDuplicates: true },
  );
  if (error) {
    console.error("Contact group membership insert failed:", error.code || "DATABASE_ERROR");
    return NextResponse.json({ error: "Could not add group members." }, { status: 400 });
  }
  return NextResponse.json({ ok: true, added: parsed.data.contact_ids.length });
}

export async function DELETE(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot edit group membership." }, { status: 403 });
  const parsed = z.object({ contact_id: z.string().uuid() }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "A valid contact id is required." }, { status: 400 });
  const { data: group, error: groupError } = await context.supabase.from("contact_groups").select("id")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (groupError) return NextResponse.json({ error: "Could not verify contact group." }, { status: 500 });
  if (!group) return NextResponse.json({ error: "Contact group not found." }, { status: 404 });
  const { error } = await context.supabase.from("contact_group_members").delete()
    .eq("workspace_id", context.workspaceId).eq("group_id", params.id).eq("contact_id", parsed.data.contact_id);
  if (error) {
    console.error("Contact group membership delete failed:", error.code || "DATABASE_ERROR");
    return NextResponse.json({ error: "Could not remove group member." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
