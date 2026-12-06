import { NextResponse, type NextRequest } from "next/server";
import sanitizeHtml from "sanitize-html";
import { z } from "zod";
import { getApiContext, hasAdminAccess, hasEditAccess } from "@/lib/api-context";

const resourceConfig = {
  contacts: { table: "contacts", searchField: "email", softDelete: true, schema: z.object({
    email: z.string().email().transform((value) => value.toLowerCase()),
    first_name: z.string().max(120).optional().nullable(),
    last_name: z.string().max(120).optional().nullable(),
    company: z.string().max(200).optional().nullable(),
    phone: z.string().max(60).optional().nullable(),
    tags: z.array(z.string().max(60)).optional(),
    custom_fields: z.record(z.unknown()).optional(),
  }).strict() },
  groups: { table: "contact_groups", searchField: "name", schema: z.object({
    name: z.string().trim().min(1).max(120)
      .refine((value) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Group names must be human-readable labels, not email addresses."),
    description: z.string().max(1000).optional().nullable(),
  }).strict() },
  segments: { table: "saved_segments", searchField: "name", schema: z.object({
    name: z.string().min(1).max(120),
    description: z.string().max(1000).optional().nullable(),
    filters: z.record(z.unknown()).default({}),
  }).strict() },
  templates: { table: "email_templates", searchField: "name", softDelete: true, schema: z.object({
    name: z.string().min(1).max(120),
    category: z.string().max(80).default("General"),
    description: z.string().max(1000).optional().nullable(),
    subject: z.string().min(1).max(500),
    html_body: z.string().max(500000).default(""),
    text_body: z.string().max(200000).default(""),
    default_sender: z.string().max(320).optional().nullable(),
    active: z.boolean().default(true),
  }).strict() },
  scheduled: { table: "scheduled_tasks", searchField: "status", schema: z.object({
    campaign_id: z.string().uuid().optional().nullable(),
    workflow_id: z.string().uuid().optional().nullable(),
    task_type: z.enum(["campaign", "workflow"]),
    run_at: z.string().datetime(),
    timezone: z.string().min(1).max(100).default("UTC"),
  }).strict() },
  automations: { table: "automation_workflows", searchField: "name", schema: z.object({
    name: z.string().min(1).max(160),
    description: z.string().max(2000).optional().nullable(),
    trigger_type: z.enum(["scheduled", "event", "manual"]),
    trigger_config: z.record(z.unknown()).default({}),
    status: z.enum(["draft", "active", "paused", "archived"]).default("draft"),
  }).strict() },
  suppressions: { table: "suppression_list", searchField: "email", schema: z.object({
    email: z.string().email().transform((value) => value.toLowerCase()),
    reason: z.enum(["unsubscribe", "complaint", "hard_bounce", "manual", "invalid"]),
    source: z.string().max(200).optional().nullable(),
  }).strict() },
} as const;

type ResourceName = keyof typeof resourceConfig;

function isResourceName(value: string): value is ResourceName {
  return Object.prototype.hasOwnProperty.call(resourceConfig, value);
}

type InsertResult = { data: unknown; error: { code: string } | null; validationError?: unknown };

async function insertResourceRecord(
  context: NonNullable<Awaited<ReturnType<typeof getApiContext>>>,
  resource: ResourceName,
  body: unknown,
): Promise<InsertResult> {
  const workspaceId = context.workspaceId;
  const createdBy = context.userId;
  switch (resource) {
    case "contacts": {
      const parsed = resourceConfig.contacts.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("contacts").insert({ ...parsed.data, workspace_id: workspaceId }).select("*").single();
    }
    case "groups": {
      const parsed = resourceConfig.groups.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("contact_groups").insert({ ...parsed.data, workspace_id: workspaceId, created_by: createdBy }).select("*").single();
    }
    case "segments": {
      const parsed = resourceConfig.segments.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("saved_segments").insert({ ...parsed.data, workspace_id: workspaceId, created_by: createdBy }).select("*").single();
    }
    case "templates": {
      const parsed = resourceConfig.templates.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("email_templates").insert({
        ...parsed.data,
        html_body: sanitizeHtml(parsed.data.html_body),
        workspace_id: workspaceId,
        created_by: createdBy,
      }).select("*").single();
    }
    case "scheduled": {
      const parsed = resourceConfig.scheduled.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("scheduled_tasks").insert({ ...parsed.data, workspace_id: workspaceId }).select("*").single();
    }
    case "automations": {
      const parsed = resourceConfig.automations.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("automation_workflows").insert({ ...parsed.data, workspace_id: workspaceId, created_by: createdBy }).select("*").single();
    }
    case "suppressions": {
      const parsed = resourceConfig.suppressions.schema.safeParse(body);
      if (!parsed.success) return { data: null, error: null, validationError: parsed.error.flatten() };
      return context.supabase.from("suppression_list").insert({ ...parsed.data, workspace_id: workspaceId }).select("*").single();
    }
  }
}

export async function GET(request: NextRequest, { params }: { params: { resource: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication and workspace access are required." }, { status: 401 });
  if (params.resource === "logs") {
    const searchParams = request.nextUrl.searchParams;
    const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 25, 1), 100);
    const offset = Math.max(Number(searchParams.get("offset")) || 0, 0);
    const search = searchParams.get("search")?.trim();
    let query = context.supabase.from("email_logs").select("*", { count: "exact" })
      .eq("workspace_id", context.workspaceId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (search) query = query.ilike("recipient_email", `%${search.replace(/[%_,]/g, "")}%`);
    const { data, error, count } = await query;
    if (error) return NextResponse.json({ error: "Could not load workspace email logs." }, { status: 500 });
    return NextResponse.json({ data, count: count ?? 0, limit, offset });
  }
  if (!isResourceName(params.resource)) return NextResponse.json({ error: "Unknown resource." }, { status: 404 });

  const config = resourceConfig[params.resource];
  const searchParams = request.nextUrl.searchParams;
  const limit = Math.min(Math.max(Number(searchParams.get("limit")) || 25, 1), 100);
  const offset = Math.max(Number(searchParams.get("offset")) || 0, 0);
  let query = context.supabase.from(config.table).select("*", { count: "exact" })
    .eq("workspace_id", context.workspaceId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);
  const search = searchParams.get("search")?.trim();
  if (search && params.resource === "contacts") {
    const safeSearch = search.replace(/[^a-zA-Z0-9\u0080-\uFFFF@.+\- ]/g, "").trim();
    if (safeSearch) {
      const pattern = `*${safeSearch}*`;
      query = query.or([
        `email.ilike.${pattern}`,
        `first_name.ilike.${pattern}`,
        `last_name.ilike.${pattern}`,
        `company.ilike.${pattern}`,
      ].join(","));
    }
  } else if (search) {
    query = query.ilike(config.searchField, `%${search.replace(/[%_,]/g, "")}%`);
  }
  if ("softDelete" in config && config.softDelete) query = query.is("deleted_at", null);

  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: "Could not load workspace data." }, { status: 500 });
  return NextResponse.json({ data, count: count ?? 0, limit, offset });
}

export async function POST(request: NextRequest, { params }: { params: { resource: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication and workspace access are required." }, { status: 401 });
  if (!isResourceName(params.resource)) return NextResponse.json({ error: "Unknown resource." }, { status: 404 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot create records." }, { status: 403 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const { data, error, validationError } = await insertResourceRecord(context, params.resource, body);
  if (validationError) return NextResponse.json({ error: "Invalid resource data.", details: validationError }, { status: 400 });
  if (error) {
    return NextResponse.json({ error: error.code === "23505" ? "A record with the same unique value already exists." : "Could not create record." }, { status: error.code === "23505" ? 409 : 400 });
  }
  return NextResponse.json({ data }, { status: 201 });
}

export async function PATCH(request: NextRequest, { params }: { params: { resource: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication and workspace access are required." }, { status: 401 });
  if (!isResourceName(params.resource)) return NextResponse.json({ error: "Unknown resource." }, { status: 404 });
  if (!hasEditAccess(context.role)) return NextResponse.json({ error: "Viewer role cannot update records." }, { status: 403 });

  const config = resourceConfig[params.resource];
  const schema = config.schema.partial();
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  const envelope = z.object({ id: z.string().uuid(), values: schema }).strict().safeParse(body);
  if (!envelope.success || Object.keys(envelope.data?.values ?? {}).length === 0) {
    return NextResponse.json({ error: "Provide a record id and at least one valid field." }, { status: 400 });
  }

  const { id, values } = envelope.data;
  const safeValues = params.resource === "templates" && "html_body" in values && typeof values.html_body === "string"
    ? { ...values, html_body: sanitizeHtml(values.html_body) }
    : values;
  const { data, error } = await context.supabase.from(config.table).update(safeValues)
    .eq("workspace_id", context.workspaceId).eq("id", id).select("*").maybeSingle();
  if (error) return NextResponse.json({ error: "Could not update record." }, { status: 400 });
  if (!data) return NextResponse.json({ error: "Record not found." }, { status: 404 });
  return NextResponse.json({ data });
}

export async function DELETE(request: NextRequest, { params }: { params: { resource: string } }) {
  const context = await getApiContext();
  if (!context) return NextResponse.json({ error: "Authentication and workspace access are required." }, { status: 401 });
  if (!isResourceName(params.resource)) return NextResponse.json({ error: "Unknown resource." }, { status: 404 });
  if (!hasAdminAccess(context.role)) return NextResponse.json({ error: "Only workspace admins can delete records." }, { status: 403 });

  const config = resourceConfig[params.resource];
  const id = request.nextUrl.searchParams.get("id");
  if (!id || !z.string().uuid().safeParse(id).success) return NextResponse.json({ error: "A valid record id is required." }, { status: 400 });
  if (params.resource === "suppressions") {
    const { data: record } = await context.supabase.from(config.table).select("reason").eq("workspace_id", context.workspaceId).eq("id", id).maybeSingle();
    if (record?.reason !== "manual") return NextResponse.json({ error: "Compliance suppressions cannot be removed here." }, { status: 403 });
  }

  if ("softDelete" in config && config.softDelete) {
    const { error } = await context.supabase.from(config.table).update({ deleted_at: new Date().toISOString() })
      .eq("workspace_id", context.workspaceId).eq("id", id);
    if (error) return NextResponse.json({ error: "Could not archive record." }, { status: 400 });
  } else {
    const { error } = await context.supabase.from(config.table).delete().eq("workspace_id", context.workspaceId).eq("id", id);
    if (error) return NextResponse.json({ error: "Could not delete record." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
