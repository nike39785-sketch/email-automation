import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const consentSchema = z.object({
  action: z.enum(["granted", "withdrawn"]),
  consent_source: z.string().trim().min(2).max(120),
  evidence: z.string().trim().min(3).max(1000),
}).strict();

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot change consent records." }, { status: 403 });

  const parsed = consentSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "Consent action requires a source and evidence/reference.", details: parsed.error.flatten() }, { status: 400 });
  }

  const { error } = await createSupabaseAdminClient().rpc("record_contact_consent", {
    p_workspace_id: context.workspaceId,
    p_contact_id: params.id,
    p_user_id: context.userId,
    p_action: parsed.data.action,
    p_consent_source: parsed.data.consent_source,
    p_evidence: parsed.data.evidence,
  });
  if (error) {
    if (error.message.includes("Suppressed contacts")) {
      return NextResponse.json({ error: "A suppressed recipient cannot be opted in. Resolve the suppression through the compliance process." }, { status: 409 });
    }
    if (error.message.includes("Contact not found")) return NextResponse.json({ error: "Contact not found in this workspace." }, { status: 404 });
    if (error.message.includes("Workspace edit permission")) return NextResponse.json({ error: "Workspace edit permission required." }, { status: 403 });
    return NextResponse.json({ error: "Could not record the consent action. Check the source and evidence." }, { status: 400 });
  }
  return NextResponse.json({
    ok: true,
    status: parsed.data.action === "granted" ? "explicit" : "withdrawn",
    message: parsed.data.action === "granted"
      ? "Documented consent was recorded in the workspace audit history."
      : "Consent withdrawal was recorded and marketing sends are blocked.",
  });
}
