const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const dotenv = require("dotenv");
const { Client } = require("pg");

const root = path.resolve(__dirname, "..");
dotenv.config({ path: path.join(root, ".env.local"), quiet: true });

const migrationDir = path.join(root, "database", "migrations");
const lockClassId = 1364540243;
const lockObjectId = 1;

function getDatabaseUrl() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) {
    throw new Error("SUPABASE_DB_URL is missing in .env.local.");
  }
  try {
    const parsed = new URL(url);
    if (!["postgres:", "postgresql:"].includes(parsed.protocol)) {
      throw new Error("Unsupported protocol");
    }
  } catch {
    throw new Error("SUPABASE_DB_URL must be a valid PostgreSQL connection URL.");
  }
  return url;
}

function createClient() {
  return new Client({
    connectionString: getDatabaseUrl(),
    ssl: { rejectUnauthorized: false },
    connectionTimeoutMillis: 10000,
    application_name: "qordic-email-automation-migrations",
  });
}

function getMigrations() {
  if (!fs.existsSync(migrationDir)) {
    throw new Error(`Migration directory not found: ${migrationDir}`);
  }
  return fs.readdirSync(migrationDir)
    .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/i.test(name))
    .sort((left, right) => Number(left.match(/^\d+/)[0]) - Number(right.match(/^\d+/)[0]))
    .map((name) => {
      const sql = fs.readFileSync(path.join(migrationDir, name), "utf8");
      return {
        name,
        sql,
        checksum: crypto.createHash("sha256").update(sql).digest("hex"),
      };
    });
}

function safeConnectionError(error) {
  return `${error?.name || "ConnectionError"}${error?.code ? ` (${error.code})` : ""}`;
}

module.exports = {
  createClient,
  getMigrations,
  lockClassId,
  lockObjectId,
  safeConnectionError,
};
