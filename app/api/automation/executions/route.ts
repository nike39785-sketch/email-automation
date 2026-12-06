import { NextResponse } from "next/server";
import { getApiContext } from "@/lib/api-context";

export async function GET() {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data, error } = await context.supabase.from("automation_executions")
    .select("id, workflow_id, contact_id, status, current_step, available_at, last_error, started_at, completed_at, created_at, automation_workflows(name)")
    .eq("workspace_id", context.workspaceId).order("created_at", { ascending: false }).limit(100);
  if (error) return NextResponse.json({ error: "Could not load automation history." }, { status: 500 });
  return NextResponse.json({ data });
}
