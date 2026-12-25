#!/usr/bin/env node
/**
 * Applies drizzle/*.sql in order, tracking them in _nobty_migrations.
 * Each file runs inside its own transaction, so a failure leaves the database
 * in the last good state.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import pg from "pg";

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const dir = path.join(process.cwd(), "drizzle");
const files = (await readdir(dir)).filter((file) => file.endsWith(".sql")).sort();

const client = new pg.Client({
  connectionString: url,
  ssl: /sslmode=require|supabase|neon/.test(url) ? { rejectUnauthorized: false } : undefined,
});

await client.connect();
await client.query(`
  create table if not exists _nobty_migrations (
    name text primary key,
    applied_at timestamptz not null default now()
  )
`);

const { rows } = await client.query("select name from _nobty_migrations");
const applied = new Set(rows.map((row) => row.name));

for (const file of files) {
  if (applied.has(file)) {
    console.log(`= ${file} (already applied)`);
    continue;
  }
  const sql = await readFile(path.join(dir, file), "utf8");
  console.log(`> ${file}`);
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("insert into _nobty_migrations (name) values ($1)", [file]);
    await client.query("commit");
    console.log(`✓ ${file}`);
  } catch (error) {
    await client.query("rollback");
    console.error(`✗ ${file}: ${error.message}`);
    await client.end();
    process.exit(1);
  }
}

await client.end();
console.log(`Done — ${files.length} migration file(s) processed.`);
