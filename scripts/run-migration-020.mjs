#!/usr/bin/env node
/**
 * Run supabase/migrations/020_day_schedule_overrides.sql
 * Usage: SUPABASE_DB_PASSWORD='…' node scripts/run-migration-020.mjs
 */
import fs from "node:fs";
import pg from "pg";

const password = process.env.SUPABASE_DB_PASSWORD?.trim();
if (!password) {
  console.error("Missing SUPABASE_DB_PASSWORD.");
  process.exit(1);
}

const ref = "dbbncprluqjrofjemfbg";
const sql = fs.readFileSync(
  new URL("../supabase/migrations/020_day_schedule_overrides.sql", import.meta.url),
  "utf8",
);
const client = new pg.Client({
  host: "aws-0-eu-west-2.pooler.supabase.com",
  port: 5432,
  user: `postgres.${ref}`,
  password,
  database: "postgres",
  ssl: { rejectUnauthorized: false },
  connectionTimeoutMillis: 15000,
});

try {
  await client.connect();
  await client.query(sql);
  const check = await client.query(
    "select to_regclass('public.day_schedule_overrides') as tbl",
  );
  console.log("Migration 020 OK:", check.rows[0]);
} catch (e) {
  console.error("Migration failed:", e.message);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
