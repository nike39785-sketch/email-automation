import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext } from "@/lib/api-context";

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("workspace_members")
    .select("workspace_id, role, workspaces(id, name, type, timezone)")
    .eq("user_id", context.userId)
    .order("created_at", { ascending: true });
  if (error) return NextResponse.json({ error: "Could not load workspaces." }, { status: 500 });
  return NextResponse.json({ data, activeId: context.workspaceId });
}

export async function POST(request: Request) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (context.role !== "owner" && context.role !== "admin") {
    return NextResponse.json({ error: "Only workspace administrators can create a company workspace." }, { status: 403 });
  }
  const bodySchema = z.object({ name: z.string().trim().min(2).max(100), timezone: z.string().min(1).max(100).default("UTC") }).strict();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid workspace details." }, { status: 400 });
  const { data, error } = await context.supabase.rpc("create_company_workspace", {
    p_name: parsed.data.name,
    p_timezone: parsed.data.timezone,
  });
  if (error) return NextResponse.json({ error: "Could not create workspace." }, { status: 400 });
  return NextResponse.json({ id: data }, { status: 201 });
}
