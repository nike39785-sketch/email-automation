import { NextResponse } from "next/server";
import { z } from "zod";
import { getApiContext, hasEditAccess } from "@/lib/api-context";
import { addEmailsToGroup } from "@/lib/group-actions";

const entrySchema = z.object({
  email: z.string().trim().max(320),
  first_name: z.string().trim().max(120).optional(),
  last_name: z.string().trim().max(120).optional(),
  company: z.string().trim().max(200).optional(),
}).strict();

const requestSchema = z.object({
  entries: z.array(entrySchema).min(1).max(5000),
  permission_confirmed: z.literal(true),
}).strict();

/** Adds pasted email addresses to a group (creating contacts as needed). */
export async function POST(request: Request, { params }: { params: { id: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot edit groups." }, { status: 403 });
  if (!z.string().uuid().safeParse(params.id).success) return NextResponse.json({ error: "Contact group not found." }, { status: 404 });

  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    const missingConfirmation = parsed.error.issues.some((issue) => issue.path[0] === "permission_confirmed");
    return NextResponse.json({
      error: missingConfirmation
        ? "Please confirm that these people agreed to receive your emails."
        : "Add between 1 and 5000 email addresses.",
    }, { status: 400 });
  }

  const result = await addEmailsToGroup(context, params.id, parsed.data.entries);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ data: result.data }, { status: 201 });
}
