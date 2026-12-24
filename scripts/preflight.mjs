#!/usr/bin/env node
/**
 * Pre-launch environment check. Prints variable NAMES and verdicts only —
 * never values. Exit code 1 if any ERROR is reported.
 */
import process from "node:process";

const env = process.env;
const has = (name) => Boolean(env[name] && env[name].trim().length > 0);

const results = [];
const add = (level, name, message) => results.push({ level, name, message });

// Required
for (const name of ["DATABASE_URL", "APP_URL", "SUPER_ADMIN_EMAIL", "SUPER_ADMIN_PASSWORD", "CRON_SECRET"]) {
  if (!has(name)) add("ERROR", name, "required");
}

if (has("DATABASE_URL")) {
  const url = env.DATABASE_URL;
  if (!/^postgres(ql)?:\/\//.test(url)) add("ERROR", "DATABASE_URL", "must be a postgres:// URL");
  if (/supabase|neon|render|amazonaws/.test(url) && !/sslmode=require/.test(url)) {
    add("WARN", "DATABASE_URL", "remote database without sslmode=require");
  }
  if (env.DATABASE_POOL_MAX && Number(env.DATABASE_POOL_MAX) > 5 && /supabase/.test(url)) {
    add("WARN", "DATABASE_POOL_MAX", "serverless deployments should use 3–5 connections");
  }
}

if (has("APP_URL")) {
  if (env.APP_URL.startsWith("http://localhost")) {
    add("WARN", "APP_URL", "still points at localhost");
  } else if (!env.APP_URL.startsWith("https://")) {
    add("ERROR", "APP_URL", "must be https in production");
  }
}

if (has("SUPER_ADMIN_PASSWORD")) {
  if (env.SUPER_ADMIN_PASSWORD.length < 12) add("ERROR", "SUPER_ADMIN_PASSWORD", "must be at least 12 characters");
  if (["password", "changeme", "123456789012"].includes(env.SUPER_ADMIN_PASSWORD.toLowerCase())) {
    add("ERROR", "SUPER_ADMIN_PASSWORD", "is a known placeholder");
  }
}

if (has("CRON_SECRET") && env.CRON_SECRET.length < 24) {
  add("WARN", "CRON_SECRET", "use at least 32 random bytes (openssl rand -base64 32)");
}

if (env.SEED_DEMO_DATA === "true" && env.NODE_ENV === "production") {
  add("ERROR", "SEED_DEMO_DATA", "must be false in production");
}

if (!has("RESEND_API_KEY")) add("WARN", "RESEND_API_KEY", "email reminders will be skipped");
if (!has("WHATSAPP_TOKEN")) add("WARN", "WHATSAPP_TOKEN", "WhatsApp messages will be skipped");
if (!has("AI_API_KEY")) add("WARN", "AI_API_KEY", "assistant falls back to the rule engine");

const order = { ERROR: 0, WARN: 1, OK: 2 };
results.sort((a, b) => order[a.level] - order[b.level]);

console.log("NOBTY preflight — variable presence only, no values are printed.\n");
for (const result of results) {
  console.log(`${result.level.padEnd(5)} ${result.name.padEnd(26)} ${result.message}`);
}

const errors = results.filter((result) => result.level === "ERROR").length;
const warnings = results.filter((result) => result.level === "WARN").length;
console.log(`\n${errors} error(s), ${warnings} warning(s).`);
process.exit(errors > 0 ? 1 : 0);
