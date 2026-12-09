import path from "node:path";
import fs from "node:fs";
import * as schema from "./schema";

// One database handle for the whole server process.
// - DATABASE_URL set (e.g. Supabase): real Postgres via postgres-js.
// - DATABASE_URL empty: embedded Postgres (PGlite) stored in ./.data, migrated on first use.

const MIGRATIONS_FOLDER = path.join(process.cwd(), "drizzle");

export type AnyDb = import("drizzle-orm/pg-core").PgDatabase<any, typeof schema>;

declare global {
  // eslint-disable-next-line no-var
  var __dbPromise: Promise<AnyDb> | undefined;
}

async function createDb(): Promise<AnyDb> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) {
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const postgres = (await import("postgres")).default;
    // prepare:false keeps it compatible with Supabase's transaction pooler.
    const client = postgres(url, { prepare: false, max: 5 });
    return drizzle(client, { schema }) as unknown as AnyDb;
  }

  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const dataDir = process.env.PGLITE_DIR ?? path.join(process.cwd(), ".data", "pglite");
  if (dataDir !== "memory://") fs.mkdirSync(dataDir, { recursive: true });
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
  return db as unknown as AnyDb;
}

export function getDb(): Promise<AnyDb> {
  if (!globalThis.__dbPromise) globalThis.__dbPromise = createDb();
  return globalThis.__dbPromise;
}

export { schema };
