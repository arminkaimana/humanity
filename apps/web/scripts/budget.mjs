#!/usr/bin/env node
/**
 * Performance budget (Specification Section 42.1): the gzipped JavaScript and CSS needed for the first load of the
 * homepage and of the submission page must stay under 200 KiB. Reads the Vite manifest of the production build.
 */
import { readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const LIMIT = 200 * 1024;
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");
const manifestPath = join(dist, ".vite", "manifest.json");
if (!existsSync(manifestPath)) {
  console.error("No build manifest found. Run `pnpm --filter @humanity/web build` first.");
  process.exit(2);
}
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const gz = (file) => gzipSync(readFileSync(join(dist, file)), { level: 9 }).length;

/** Collects a chunk with its static imports and their CSS (what the browser fetches before the page can render). */
function closure(key, seen = new Set()) {
  if (seen.has(key)) return seen;
  seen.add(key);
  for (const dep of manifest[key]?.imports ?? []) closure(dep, seen);
  return seen;
}
function files(keys) {
  const out = new Set();
  for (const k of keys) {
    const c = manifest[k];
    if (!c) continue;
    out.add(c.file);
    for (const css of c.css ?? []) out.add(css);
  }
  return [...out];
}

const entryKey = Object.keys(manifest).find((k) => manifest[k].isEntry);
if (!entryKey) {
  console.error("No entry chunk in the manifest.");
  process.exit(2);
}
const initial = closure(entryKey);
const writeKey = Object.keys(manifest).find((k) => /src\/pages\/Write\.tsx$/.test(k));
const routes = [
  { name: "Initial load (homepage)", keys: [...initial] },
  { name: "Submission page (initial + Write)", keys: [...closure(writeKey ?? entryKey, new Set(initial))] },
];

let failed = false;
const fmt = (n) => `${(n / 1024).toFixed(1)} KiB`;
for (const r of routes) {
  const list = files(r.keys).map((f) => ({ f, size: gz(f) }));
  const total = list.reduce((a, b) => a + b.size, 0);
  console.log(`\n${r.name}: ${fmt(total)} gzipped (limit ${fmt(LIMIT)})`);
  for (const { f, size } of list.sort((a, b) => b.size - a.size)) console.log(`  ${fmt(size).padStart(10)}  ${f}`);
  if (total > LIMIT) {
    failed = true;
    console.error(`  OVER BUDGET by ${fmt(total - LIMIT)}`);
  }
}
const html = gz("index.html");
console.log(`\nindex.html: ${fmt(html)} gzipped`);
if (failed) process.exit(1);
console.log("\nBudget OK.");
