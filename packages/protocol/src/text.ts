/** Text, timestamp and field-validation rules shared by HMP 2 objects (docs/specification/HMP-2.md Section 2). */

import { codePointLength, utf8 } from "./encoding.js";

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

export type ValidationResult = { ok: true } | { ok: false; issues: ValidationIssue[] };

export const NETWORK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/;
export const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;

/**
 * Characters forbidden in message text: C0 controls except LF, DEL, C1 controls,
 * and noncharacters. Bidirectional formatting characters are allowed because
 * right-to-left text legitimately uses them; interfaces must render text safely.
 */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_TEXT = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\uFDD0-\uFDEF\uFFFE\uFFFF]/u;
export const FORBIDDEN_LINE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/u;

export function isRfc3339Utc(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = TIMESTAMP_PATTERN.exec(value);
  if (!m) return false;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  const date = new Date(Date.UTC(2000, mo - 1, d, h, mi, s));
  date.setUTCFullYear(y); // Date.UTC maps years 0-99 to 1900-1999; set the year explicitly.
  if (y === 0) return false;
  return (
    date.getUTCFullYear() === y &&
    date.getUTCMonth() === mo - 1 &&
    date.getUTCDate() === d &&
    date.getUTCHours() === h &&
    date.getUTCMinutes() === mi &&
    date.getUTCSeconds() === s
  );
}

export function formatTimestamp(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export class Issues {
  readonly list: ValidationIssue[] = [];
  add(path: string, code: string, message: string): void {
    this.list.push({ path, code, message });
  }
  exactKeys(path: string, value: Record<string, unknown>, keys: readonly string[]): void {
    for (const k of Object.keys(value)) if (!keys.includes(k)) this.add(`${path}.${k}`, "unknown_field", "Unknown field");
    for (const k of keys) if (!(k in value)) this.add(`${path}.${k}`, "missing_field", "Missing field");
  }
  result(): ValidationResult {
    return this.list.length === 0 ? { ok: true } : { ok: false, issues: this.list };
  }
}

export function checkText(
  issues: Issues,
  path: string,
  value: unknown,
  opts: { min: number; max: number; maxBytes?: number; multiline: boolean },
): void {
  if (typeof value !== "string") return issues.add(path, "type", "Expected string");
  if (value.normalize("NFC") !== value) issues.add(path, "not_nfc", "Text must be NFC-normalized");
  const forbidden = opts.multiline ? FORBIDDEN_TEXT : FORBIDDEN_LINE;
  if (forbidden.test(value)) issues.add(path, "forbidden_character", "Text contains forbidden control characters");
  if (value !== value.trim()) issues.add(path, "untrimmed", "Text must not start or end with whitespace");
  const n = codePointLength(value);
  if (n < opts.min) issues.add(path, "too_short", `Minimum ${opts.min} characters`);
  if (n > opts.max) issues.add(path, "too_long", `Maximum ${opts.max} characters`);
  if (opts.maxBytes !== undefined) {
    try {
      if (utf8(value).length > opts.maxBytes) issues.add(path, "too_large", `Maximum ${opts.maxBytes} UTF-8 bytes`);
    } catch {
      issues.add(path, "invalid_unicode", "Invalid Unicode");
    }
  }
}

