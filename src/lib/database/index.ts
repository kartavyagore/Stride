import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  strideSql?: ReturnType<typeof postgres>;
};

export function getDb() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    return null;
  }

  if (!globalForDb.strideSql) {
    // Prepared statements disabled for Supabase Transaction Pooler (PgBouncer) compatibility
    globalForDb.strideSql = postgres(url, {
      prepare: false,
      max: 5,
      idle_timeout: 20,
      connect_timeout: 10,
    });
  }

  return drizzle(globalForDb.strideSql, { schema });
}
