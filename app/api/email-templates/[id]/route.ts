import { NextResponse } from "next/server";
import { getApiContext } from "@/lib/api-context";

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  const { data, error } = await context.supabase.from("email_templates")
    .select("id, name, category, description, subject, html_body, text_body, active")
    .eq("id", params.id)
    .eq("workspace_id", context.workspaceId)
    .eq("active", true)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return NextResponse.json({ error: "Could not load the selected template." }, { status: 500 });
  if (!data) return NextResponse.json({ error: "Active template not found in this workspace." }, { status: 404 });
  return NextResponse.json({ data });
}
