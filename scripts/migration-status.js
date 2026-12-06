const { createClient, getMigrations, safeConnectionError } = require("./migration-utils");

async function main() {
  const migrations = getMigrations();
  const client = createClient();
  try {
    await client.connect();
    await client.query("begin read only");
    const exists = await client.query("select to_regclass('public.qordic_schema_migrations') as table_name");
    let applied = new Map();
    if (exists.rows[0].table_name) {
      const result = await client.query("select name, checksum from public.qordic_schema_migrations");
      applied = new Map(result.rows.map((row) => [row.name, row.checksum]));
    }
    await client.query("commit");

    let pending = 0;
    for (const migration of migrations) {
      const checksum = applied.get(migration.name);
      if (!checksum) {
        pending += 1;
        process.stdout.write(`PENDING  ${migration.name}\n`);
      } else if (checksum !== migration.checksum) {
        process.stdout.write(`MODIFIED ${migration.name} (applied checksum differs; do not migrate)\n`);
        process.exitCode = 2;
      } else {
        process.stdout.write(`APPLIED  ${migration.name}\n`);
      }
    }
    process.stdout.write(`\n${pending} pending migration(s) of ${migrations.length} total.\n`);
  } catch (error) {
    process.stderr.write(`Could not read migration status from the configured database (${safeConnectionError(error)}). No migration was executed.\n`);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => undefined);
  }
}

main();
