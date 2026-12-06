require("dotenv").config({ path: require("node:path").resolve(__dirname, "..", ".env.local"), quiet: true });

const crypto = require("node:crypto");
const { Pool } = require("pg");
const { createWorkerCore } = require("../lib/worker-core");

const connectionString = process.env.SUPABASE_DB_URL;
if (!connectionString) {
  process.stderr.write("Worker stopped: SUPABASE_DB_URL is missing in .env.local.\n");
  process.exit(1);
}

const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
  max: Math.max(2, Number(process.env.WORKER_CONCURRENCY || 3) + 2),
  application_name: "qordic-email-worker",
});
const workerId = `${process.pid}-${crypto.randomUUID()}`;
const concurrency = Math.min(Math.max(Number(process.env.WORKER_CONCURRENCY || 3), 1), 20);
const core = createWorkerCore({ pool, workerId, concurrency });
let shuttingDown = false;

async function runWorker() {
  process.stdout.write(`Qordic email worker ${workerId} started (concurrency ${concurrency}).\n`);
  while (!shuttingDown) {
    try {
      const { jobs, executions } = await core.tick();
      if (jobs === 0 && executions === 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    } catch (error) {
      process.stderr.write(`Worker loop failed (${core.safeError(error).code}); retrying shortly.\n`);
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
}

async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  process.stdout.write("Worker shutting down; active job operations will finish before exit.\n");
  await core.closeTransports();
  await pool.end();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
pool.on("error", () => process.stderr.write("Worker database pool encountered an idle-client error.\n"));

runWorker().catch(async (error) => {
  process.stderr.write(`Worker stopped (${core.safeError(error).code}).\n`);
  await shutdown();
  process.exitCode = 1;
});
