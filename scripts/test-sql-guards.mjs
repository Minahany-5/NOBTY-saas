#!/usr/bin/env node
/**
 * Guards against SQL shapes that parse on some databases but fail on Postgres.
 *
 * Background: the monthly dashboard grouped by a *parameterised* expression
 *
 *   select to_char(starts_at at time zone $1, 'YYYY-MM-DD'), count(*) ...
 *   group by to_char(starts_at at time zone $2, 'YYYY-MM-DD')
 *
 * Drizzle binds a separate placeholder per occurrence, so Postgres cannot prove
 * the SELECT and GROUP BY expressions are identical and rejects the whole query
 * with SQLSTATE 42803 ("column must appear in the GROUP BY clause"). Because the
 * dashboard is where every brand-new business lands, the failure looked like a
 * broken registration. Compute the expression in a subquery and group by the
 * resulting column name instead.
 *
 * Run: npm run test:sql
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";

const root = process.cwd();
const failures = [];
let checks = 0;

function fail(message) {
  failures.push(message);
}

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(full)));
    else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full);
  }
  return files;
}

const files = await walk(path.join(root, "src"));

// 1. No parameter-bearing expression inside GROUP BY.
for (const file of files) {
  const source = await readFile(file, "utf8");
  const rel = path.relative(root, file);
  const matches = [...source.matchAll(/groupBy\(\s*([^)]*(?:\([^)]*\)[^)]*)*)\)/g)];
  for (const match of matches) {
    checks += 1;
    const expression = match[1];
    if (expression.includes("sql`") && expression.includes("${")) {
      fail(
        `${rel}: GROUP BY uses a parameterised expression (${expression.trim().slice(0, 80)}…) — ` +
          "Postgres will reject it with 42803. Group by a column alias from a subquery instead.",
      );
    }
  }
}

// 2. The monthly day bucket keeps its subquery shape.
const metricsPath = path.join(root, "src/lib/metrics.ts");
const metrics = await readFile(metricsPath, "utf8");
checks += 1;
if (!/\.as\("bookings_by_day"\)/.test(metrics)) {
  fail("src/lib/metrics.ts: the by-day subquery (bookings_by_day) is missing.");
}
checks += 1;
if (!/\.groupBy\(sql`day`\)/.test(metrics)) {
  fail("src/lib/metrics.ts: the by-day query must group by the plain `day` column.");
}

// 3. Every page that reads stats must be able to reach monthStats without the old shape.
checks += 1;
if (/groupBy\(sql`to_char\(/.test(metrics)) {
  fail("src/lib/metrics.ts: the old parameterised to_char(…) GROUP BY came back.");
}

if (failures.length > 0) {
  console.error(`\n${failures.length} SQL guard failure(s):\n`);
  for (const message of failures) console.error(`  ✗ ${message}`);
  process.exit(1);
}

console.log(`SQL guards: ${checks} check(s) passed.`);
