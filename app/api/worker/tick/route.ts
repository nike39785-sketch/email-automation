import { randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { Pool } from "pg";
// Shared with scripts/worker.js so both run exactly the same sending logic.
import { createWorkerCore } from "@/lib/worker-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Stop starting new rounds after this long, so a round never gets cut off by the 60s function limit.
const TIME_BUDGET_MS = 40_000;

let pool: Pool | null = null;
function getPool() {
  if (!pool) {
    const connectionString = process.env.SUPABASE_DB_URL;
    if (!connectionString) throw new Error("SUPABASE_DB_URL is not configured.");
    pool = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: Math.max(2, Number(process.env.WORKER_CONCURRENCY || 3) + 1),
      idleTimeoutMillis: 10_000,
      application_name: "qordic-email-worker-serverless",
    });
    pool.on("error", () => undefined);
  }
  return pool;
}

function isAuthorized(request: Request, secret: string): boolean {
  const header = request.headers.get("authorization") || "";
  const provided = header.startsWith("Bearer ") ? header.slice(7) : request.headers.get("x-cron-secret") || "";
  const expected = Buffer.from(secret);
  const actual = Buffer.from(provided);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Called every minute by a scheduler (cron-job.org or Vercel Cron). Sends queued email and runs automations. */
async function handle(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return NextResponse.json({ error: "CRON_SECRET is not configured." }, { status: 503 });
  if (!isAuthorized(request, secret)) return NextResponse.json({ error: "Unauthorized." }, { status: 401 });

  const started = Date.now();
  const concurrency = Math.min(Math.max(Number(process.env.WORKER_CONCURRENCY || 3), 1), 10);
  const core = createWorkerCore({ pool: getPool(), workerId: `vercel-${randomUUID()}`, concurrency });
  const totals = { rounds: 0, jobs: 0, executions: 0 };
  try {
    while (Date.now() - started < TIME_BUDGET_MS) {
      const result = await core.tick();
      totals.rounds += 1;
      totals.jobs += result.jobs;
      totals.executions += result.executions;
      if (result.jobs === 0 && result.executions === 0) break;
    }
    return NextResponse.json({ ok: true, ...totals, ms: Date.now() - started });
  } catch (error) {
    return NextResponse.json({ ok: false, ...totals, error: core.safeError(error).code }, { status: 500 });
  } finally {
    await core.closeTransports();
  }
}

export const GET = handle;
export const POST = handle;
