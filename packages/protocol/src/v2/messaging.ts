/**
 * Messaging over HMP (HIP-0003, HMP-2 Sections 3.7, 4.9 and 4.10): MLS (RFC 9420) KeyPackages and messages carried
 * in transient events that expire from Relays and are never archived.
 *
 * HMP does not parse or produce MLS here. Validity is structural, like every validity rule; the MLS library on the
 * client does the cryptography.
 */

import { SEP_V2 } from "../constants.js";
import { isSha256Hex, toHex } from "../encoding.js";
import { domainHash } from "../hash.js";
import { Issues, TIMESTAMP_PATTERN, isRfc3339Utc } from "../text.js";
import { EVENT_KINDS } from "./constants.js";
import { b64Length } from "./letter.js";

export const MLS_SCHEME = "hmp-mls-1" as const;
export const KEY_PACKAGE_ROLES = ["bot", "person"] as const;
/** Kinds that expire from Relays and are never kept by Guardians or included in manifests (Section 3.7). */
export const TRANSIENT_KINDS = ["key_package", "mls_message"] as const;

export const MESSAGING_LIMITS = {
  maxKeyPackageBytes: 16384,
  maxPayloadBytes: 16384,
  maxParts: 64,
  maxRelays: 5,
  maxKeyPackageDays: 90,
  maxMessageDays: 30,
  maxMailboxesPerQuery: 50,
} as const;

export interface KeyPackageBody {
  scheme: typeof MLS_SCHEME;
  cipher_suite: number;
  key_package: string;
  role: (typeof KEY_PACKAGE_ROLES)[number];
  relays: string[];
  expires_at: string;
}

export interface MlsMessagePart {
  /** SHA-256 of the whole MLS message, hex. */
  of: string;
  index: number;
  count: number;
}

export interface MlsMessageBody {
  scheme: typeof MLS_SCHEME;
  mailbox: string;
  payload: string;
  /** null for a whole message; set on each part of a message longer than maxPayloadBytes (Section 4.10). */
  part: MlsMessagePart | null;
  expires_at: string;
}

/** Kinds that may be kept permanently, in manifests, archives and timestamps: every kind except transient ones. */
export const ARCHIVED_KINDS = EVENT_KINDS.filter((k) => !(TRANSIENT_KINDS as readonly string[]).includes(k));

export function isTransientKind(kind: unknown): boolean {
  return (TRANSIENT_KINDS as readonly unknown[]).includes(kind);
}

/** Seconds since 1970 of an RFC 3339 UTC timestamp, for any year 1..9999. */
export function timestampSeconds(ts: string): number {
  const m = TIMESTAMP_PATTERN.exec(ts);
  if (!m) throw new Error("not an RFC 3339 UTC timestamp");
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  const date = new Date(Date.UTC(2000, mo - 1, d, h, mi, s));
  date.setUTCFullYear(y);
  return date.getTime() / 1000;
}

/** Whether a transient event has expired at the given moment (a holder rule, never a validity rule). */
export function isExpired(body: { expires_at: string }, now: Date): boolean {
  return timestampSeconds(body.expires_at) * 1000 <= now.getTime();
}

/** Welcome mailbox of a KeyPackage: HEX(domain_hash("HMP:MAILBOX:2", KeyPackageRef)). */
export function welcomeMailbox(keyPackageRef: Uint8Array): string {
  return toHex(domainHash(SEP_V2.MAILBOX, keyPackageRef));
}

function checkExpiry(issues: Issues, expiresAt: unknown, createdAt: unknown, maxDays: number): void {
  if (!isRfc3339Utc(expiresAt)) return issues.add("$.body.expires_at", "format", "Expected RFC 3339 UTC timestamp");
  if (!isRfc3339Utc(createdAt)) return;
  const span = timestampSeconds(expiresAt) - timestampSeconds(createdAt);
  if (span <= 0) issues.add("$.body.expires_at", "value", "Must be later than created_at");
  else if (span > maxDays * 86400) issues.add("$.body.expires_at", "value", `Must be at most ${maxDays} days after created_at`);
}

export function checkKeyPackageBody(issues: Issues, b: Record<string, unknown>, createdAt: unknown, isEndpoint: (u: unknown) => boolean): void {
  issues.exactKeys("$.body", b, ["scheme", "cipher_suite", "key_package", "role", "relays", "expires_at"]);
  if (b.scheme !== MLS_SCHEME) issues.add("$.body.scheme", "value", "Unsupported messaging scheme");
  if (typeof b.cipher_suite !== "number" || !Number.isSafeInteger(b.cipher_suite) || b.cipher_suite < 1 || b.cipher_suite > 65535) issues.add("$.body.cipher_suite", "value", "Expected an integer 1..65535");
  b64Length(issues, "$.body.key_package", b.key_package, (n) => n >= 1 && n <= MESSAGING_LIMITS.maxKeyPackageBytes, "a KeyPackage");
  if (!KEY_PACKAGE_ROLES.includes(b.role as never)) issues.add("$.body.role", "value", "Expected person or bot");
  const relays = b.relays;
  if (!Array.isArray(relays) || relays.length < 1 || relays.length > MESSAGING_LIMITS.maxRelays) issues.add("$.body.relays", "type", "Expected 1..5 relay URLs");
  else {
    relays.forEach((u, i) => {
      if (!isEndpoint(u)) issues.add(`$.body.relays[${i}]`, "format", "Invalid relay URL");
    });
    if (new Set(relays).size !== relays.length) issues.add("$.body.relays", "duplicate", "Relays must be distinct");
  }
  checkExpiry(issues, b.expires_at, createdAt, MESSAGING_LIMITS.maxKeyPackageDays);
}

export function checkMlsMessageBody(issues: Issues, b: Record<string, unknown>, createdAt: unknown): void {
  issues.exactKeys("$.body", b, ["scheme", "mailbox", "payload", "part", "expires_at"]);
  if (b.scheme !== MLS_SCHEME) issues.add("$.body.scheme", "value", "Unsupported messaging scheme");
  if (!isSha256Hex(b.mailbox)) issues.add("$.body.mailbox", "format", "Expected 64 lowercase hex characters");
  b64Length(issues, "$.body.payload", b.payload, (n) => n >= 1 && n <= MESSAGING_LIMITS.maxPayloadBytes, "an MLS message");
  const part = b.part;
  if (part !== null) {
    if (typeof part !== "object" || part === undefined || Array.isArray(part)) issues.add("$.body.part", "type", "Expected null or { of, index, count }");
    else {
      const p = part as Record<string, unknown>;
      issues.exactKeys("$.body.part", p, ["of", "index", "count"]);
      if (!isSha256Hex(p.of)) issues.add("$.body.part.of", "format", "Expected 64 lowercase hex characters");
      const isInt = (v: unknown, lo: number, hi: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= lo && v <= hi;
      if (!isInt(p.count, 2, MESSAGING_LIMITS.maxParts)) issues.add("$.body.part.count", "value", "Expected an integer 2..64");
      if (!isInt(p.index, 0, MESSAGING_LIMITS.maxParts - 1)) issues.add("$.body.part.index", "value", "Expected an integer 0..63");
      else if (typeof p.count === "number" && (p.index as number) >= p.count) issues.add("$.body.part.index", "value", "Must be less than count");
    }
  }
  checkExpiry(issues, b.expires_at, createdAt, MESSAGING_LIMITS.maxMessageDays);
}
