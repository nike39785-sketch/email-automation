import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { addEmailsToGroup, findOrCreateGroup } from "@/lib/group-actions";

const createSchema = z.object({
  name: z.string().max(200),
  entries: z.array(z.object({
    email: z.string().trim().max(320),
    first_name: z.string().trim().max(120).optional(),
    last_name: z.string().trim().max(120).optional(),
    company: z.string().trim().max(200).optional(),
  }).strict()).max(20000).default([]),
  permission_confirmed: z.boolean().default(false),
}).strict();

/** Creates a group and (optionally) adds the pasted emails to it in one step. */
export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot create groups." }, { status: 403 });
  const parsed = createSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Enter a group name and up to 20,000 emails." }, { status: 400 });
  const { name, entries, permission_confirmed: confirmed } = parsed.data;
  if (entries.length > 0 && !confirmed) {
    return NextResponse.json({ error: "Please confirm that these people agreed to receive your emails." }, { status: 400 });
  }
  const group = await findOrCreateGroup(context, name, false);
  if (!group.ok) return NextResponse.json({ error: group.error }, { status: group.status });
  if (entries.length === 0) return NextResponse.json({ data: { group: group.data, summary: null } }, { status: 201 });
  const added = await addEmailsToGroup(context, group.data.id, entries);
  if (!added.ok) {
    await context.supabase.from("contact_groups").delete().eq("workspace_id", context.workspaceId).eq("id", group.data.id);
    return NextResponse.json({ error: added.error }, { status: added.status });
  }
  return NextResponse.json({ data: { group: group.data, summary: added.data } }, { status: 201 });
}

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data: groups, error: groupError } = await context.supabase.from("contact_groups")
    .select("id, name, description, created_at, updated_at")
    .eq("workspace_id", context.workspaceId).order("name").limit(500);
  if (groupError) {
    console.error("Contact group listing failed:", groupError.code || "DATABASE_ERROR");
    return NextResponse.json({ error: "Could not load contact groups." }, { status: 500 });
  }

  // Count members per group without sending long id lists to the API.
  const counted = await Promise.all((groups ?? []).map(async (group) => {
    const { data: summary, error } = await context.supabase.rpc("group_audience_summary", {
      p_workspace_id: context.workspaceId,
      p_group_id: group.id,
    });
    if (!error && summary) return { ...group, member_count: Number(summary.total) || 0, ready_count: Number(summary.ready) || 0 };
    // Fallback before migration 033 is applied: raw membership count.
    const { count } = await context.supabase.from("contact_group_members")
      .select("contact_id", { count: "exact", head: true })
      .eq("workspace_id", context.workspaceId).eq("group_id", group.id);
    return { ...group, member_count: count ?? 0, ready_count: null };
  }));
  return NextResponse.json({ data: counted });
}
