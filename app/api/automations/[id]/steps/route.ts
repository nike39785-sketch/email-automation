import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";

const stepSchema = z.object({
  step_order: z.number().int().min(0).max(49),
  step_type: z.enum(["send_email", "wait", "condition", "stop", "add_tag", "update_contact", "add_to_group", "remove_from_group"]),
  config: z.record(z.unknown()).default({}),
}).strict();

export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { data: workflow } = await context.supabase.from("automation_workflows").select("id")
    .eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (!workflow) return NextResponse.json({ error: "Workflow not found." }, { status: 404 });
  const { data, error } = await context.supabase.from("automation_steps")
    .select("id, step_order, step_type, config").eq("workflow_id", params.id)
    .order("step_order", { ascending: true });
  if (error) return NextResponse.json({ error: "Could not load workflow steps." }, { status: 500 });
  return NextResponse.json({ data });
}

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot edit workflows." }, { status: 403 });
  const parsed = z.object({ steps: z.array(stepSchema).min(1).max(50) }).strict()
    .safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid workflow steps.", details: parsed.error.flatten() }, { status: 400 });
  const { data: workflow } = await context.supabase.from("automation_workflows")
    .select("id").eq("id", params.id).eq("workspace_id", context.workspaceId).maybeSingle();
  if (!workflow) return NextResponse.json({ error: "Workflow not found." }, { status: 404 });

  const orders = parsed.data.steps.map((step) => step.step_order);
  if (new Set(orders).size !== orders.length) return NextResponse.json({ error: "Step order values must be unique." }, { status: 400 });
  if (orders.some((order, index) => order !== index)) {
    return NextResponse.json({ error: "Step order values must be sequential starting at zero." }, { status: 400 });
  }
  const templateIds = parsed.data.steps
    .filter((step) => step.step_type === "send_email" && typeof step.config.template_id === "string")
    .map((step) => step.config.template_id as string);
  if (templateIds.length > 0) {
    const { data: templates, error } = await context.supabase.from("email_templates").select("id")
      .eq("workspace_id", context.workspaceId).in("id", templateIds);
    if (error || new Set((templates ?? []).map((template) => template.id)).size !== new Set(templateIds).size) {
      return NextResponse.json({ error: "Follow-up template must belong to this workspace." }, { status: 400 });
    }
  }
  const { data, error } = await context.supabase.from("automation_steps").upsert(
    parsed.data.steps.map((step) => ({ workflow_id: params.id, ...step })),
    { onConflict: "workflow_id,step_order" },
  ).select("id, step_order, step_type, config");
  if (error) return NextResponse.json({ error: "Could not save workflow steps." }, { status: 400 });
  return NextResponse.json({ data });
}
