#!/usr/bin/env node
/**
 * Checks apps/reader/humanity-reader.html (Specification Section 39):
 *  - under 500 KiB;
 *  - no external URLs in src/href/action attributes and no remote url() in CSS;
 *  - a restrictive Content Security Policy whose script and style hashes match the inline blocks.
 * `--fix` rewrites the CSP with the current hashes after editing the inline code.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const file = join(dirname(fileURLToPath(import.meta.url)), "..", "humanity-reader.html");
let html = readFileSync(file, "utf8");
const LIMIT = 500 * 1024;
const errors = [];

const sha = (s) => `'sha256-${createHash("sha256").update(s, "utf8").digest("base64")}'`;
const scripts = [...html.matchAll(/<script(?![^>]*type="text\/plain")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
const csp = [
  "default-src 'none'",
  `script-src ${scripts.map(sha).join(" ")}`,
  `style-src ${styles.map(sha).join(" ")}`,
  "img-src 'none'",
  "connect-src 'none'",
  "font-src 'none'",
  "object-src 'none'",
  "media-src 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");

const metaRe = /<meta http-equiv="Content-Security-Policy" content="([^"]*)">/;
const meta = metaRe.exec(html);
if (process.argv.includes("--fix")) {
  if (!meta) throw new Error("CSP meta tag not found");
  html = html.replace(metaRe, `<meta http-equiv="Content-Security-Policy" content="${csp}">`);
  writeFileSync(file, html);
  console.log("CSP updated.");
} else if (!meta || meta[1] !== csp) {
  errors.push("Content-Security-Policy is missing or its hashes are stale (run `pnpm --filter @humanity/reader fix-csp`).");
}

for (const m of html.matchAll(/\s(src|href|action|xlink:href|srcset|poster|data)\s*=\s*["']?([^"'\s>]+)/gi)) {
  if (/^(https?:|\/\/|ftp:|ws:|wss:|data:|blob:|javascript:)/i.test(m[2])) errors.push(`External or unsafe URL in ${m[1]}: ${m[2]}`);
}
for (const m of styles.join("\n").matchAll(/url\(\s*['"]?([^'")]+)/gi)) errors.push(`url() reference in CSS: ${m[1]}`);
if (/@import/i.test(styles.join("\n"))) errors.push("@import in CSS");
if (/\.innerHTML\s*=|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(scripts.join("\n"))) errors.push("HTML injection or eval primitives found in reader scripts");
if (/\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource/.test(scripts.join("\n"))) errors.push("Network API found in reader scripts");

const size = Buffer.byteLength(html, "utf8");
if (size >= LIMIT) errors.push(`File is ${size} bytes; the budget is under ${LIMIT} bytes.`);

console.log(`humanity-reader.html: ${(size / 1024).toFixed(1)} KiB (limit 500 KiB), ${scripts.length} inline script(s), ${styles.length} style block(s).`);
if (errors.length) {
  for (const e of errors) console.error(`FAIL: ${e}`);
  process.exit(1);
}
console.log("Reader check OK.");
