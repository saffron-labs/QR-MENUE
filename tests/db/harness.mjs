// In-memory Postgres (PGlite) loaded with every migration + the seed, for testing SQL without a Supabase project.
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const root = new URL("../../supabase/", import.meta.url);

export const freshDb = async ({ seed = true } = {}) => {
  const db = new PGlite({ extensions: { pgcrypto } });
  // Stand-ins for what Supabase provides.
  await db.exec(`
    create schema if not exists extensions;
    do $$ begin create role anon; exception when duplicate_object then null; end $$;
    do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
    do $$ begin create role service_role; exception when duplicate_object then null; end $$;
  `);
  const files = readdirSync(new URL("migrations/", root)).filter((f) => f.endsWith(".sql")).sort();
  for (const f of files) {
    if (f === "0002_public_rpc.sql" && seed) {
      // 0002 updates image urls on seeded rows; load the seed first, like the live project.
      await db.exec(readFileSync(new URL("seed.sql", root), "utf8").replace(/^\s*begin;|commit;\s*$/gim, ""));
    }
    try { await db.exec(readFileSync(new URL(`migrations/${f}`, root), "utf8")); }
    catch (e) { throw new Error(`${f}: ${e.message}`); }
  }
  return db;
};

/** Calls an RPC like supabase-js would and returns its jsonb result. */
export const rpc = async (db, fn, args) => {
  const keys = Object.keys(args);
  const sql = `select ${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as r`;
  const vals = keys.map((k) => (args[k] !== null && typeof args[k] === "object" ? JSON.stringify(args[k]) : args[k]));
  const { rows } = await db.query(sql, vals);
  return rows[0].r;
};
