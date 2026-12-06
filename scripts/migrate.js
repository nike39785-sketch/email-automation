const { createClient, getMigrations, lockClassId, lockObjectId, safeConnectionError } = require("./migration-utils");

async function main() {
  const client = createClient();
  let locked = false;
  try {
    await client.connect();
    await client.query("select pg_advisory_lock($1, $2)", [lockClassId, lockObjectId]);
    locked = true;
    await client.query(`
      create table if not exists public.qordic_schema_migrations (
        name text primary key,
        checksum text not null,
        applied_at timestamptz not null default now()
      )
    `);

    const appliedResult = await client.query("select name, checksum from public.qordic_schema_migrations");
    const applied = new Map(appliedResult.rows.map((row) => [row.name, row.checksum]));
    const migrations = getMigrations();
    let appliedCount = 0;

    for (const migration of migrations) {
      const previousChecksum = applied.get(migration.name);
      if (previousChecksum) {
        if (previousChecksum !== migration.checksum) {
          throw new Error(`Applied migration was modified: ${migration.name}. Add a new migration instead.`);
        }
        continue;
      }

      process.stdout.write(`Applying ${migration.name}... `);
      await client.query("begin");
      try {
        await client.query(migration.sql);
        await client.query(
          "insert into public.qordic_schema_migrations (name, checksum) values ($1, $2)",
          [migration.name, migration.checksum],
        );
        await client.query("commit");
      } catch (error) {
        await client.query("rollback");
        throw error;
      }
      appliedCount += 1;
      process.stdout.write("done\n");
    }
    process.stdout.write(`Migration run complete. Applied ${appliedCount} migration(s); ${migrations.length - appliedCount} already current.\n`);
  } catch (error) {
    process.stderr.write(`Migration failed: ${error.message || safeConnectionError(error)}\n`);
    process.exitCode = 1;
  } finally {
    if (locked) {
      try {
        await client.query("select pg_advisory_unlock($1, $2)", [lockClassId, lockObjectId]);
      } catch {
        process.stderr.write("Warning: unable to release migration lock explicitly; PostgreSQL releases it when the connection closes.\n");
      }
    }
    await client.end().catch(() => undefined);
  }
}

main();
