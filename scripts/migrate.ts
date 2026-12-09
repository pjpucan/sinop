// Applies migrations in ./drizzle to DATABASE_URL (Supabase) or the local PGlite database.
import path from "node:path";

async function main() {
  const url = process.env.DATABASE_URL?.trim();
  const migrationsFolder = path.join(process.cwd(), "drizzle");
  if (url) {
    const postgres = (await import("postgres")).default;
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    const client = postgres(url, { max: 1, prepare: false });
    await migrate(drizzle(client), { migrationsFolder });
    await client.end();
    console.log("Migrated Postgres at DATABASE_URL");
  } else {
    const { getDb } = await import("../src/db");
    await getDb(); // PGlite migrates on open
    console.log("Migrated local PGlite database in ./.data/pglite");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
