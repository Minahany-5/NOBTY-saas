#!/usr/bin/env node
/**
 * Scans the build output for anything that looks like a real secret.
 * Prints file names and patterns only — never a matching value.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

const roots = [".next", "src", "public"].filter(Boolean);
const patterns = [
  { name: "postgres connection string", re: /postgres(?:ql)?:\/\/[^\s"'`]*:[^\s"'`@]+@/ },
  { name: "resend key", re: /re_[A-Za-z0-9]{20,}/ },
  { name: "meta/system user token", re: /EAA[A-Za-z0-9]{30,}/ },
  { name: "google api key", re: /AIza[0-9A-Za-z_-]{30,}/ },
  { name: "openai key", re: /sk-[A-Za-z0-9]{32,}/ },
  { name: "groq key", re: /gsk_[A-Za-z0-9]{30,}/ },
  { name: "private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: "svix secret", re: /whsec_[A-Za-z0-9+/=]{20,}/ },
];

async function* walk(dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (["node_modules", ".git", "cache"].includes(entry.name)) continue;
      yield* walk(full);
    } else {
      yield full;
    }
  }
}

let scanned = 0;
const findings = [];

for (const root of roots) {
  for await (const file of walk(root)) {
    const info = await stat(file).catch(() => null);
    if (!info || info.size > 4 * 1024 * 1024) continue;
    if (!/\.(js|mjs|ts|tsx|json|css|html|map|txt|md)$/.test(file)) continue;
    const text = await readFile(file, "utf8").catch(() => "");
    scanned += 1;
    for (const pattern of patterns) {
      if (pattern.re.test(text)) findings.push(`${file}: ${pattern.name}`);
    }
  }
}

if (findings.length > 0) {
  console.error(`✗ Possible secrets found in ${findings.length} file(s):`);
  for (const finding of findings.slice(0, 40)) console.error(`  - ${finding}`);
  process.exit(1);
}

console.log(`✓ No secrets found (${scanned} files scanned).`);
