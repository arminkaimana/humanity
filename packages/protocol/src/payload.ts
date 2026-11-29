/** Canonical message payload (Specification Sections 5.4, 8.3, 8.4, 8.5). */

import {
  AUTHORSHIP_TYPES,
  CATEGORIES,
  IDENTITY_TYPES,
  LINEAGE_ITERATIONS,
  LINEAGE_SCHEME,
  MESSAGE_LIMITS,
  PROTOCOL,
  PROTOCOL_VERSION,
  RECIPIENT_TYPES,
  SEP,
  type Authorship,
  type Category,
  type IdentityType,
  type RecipientType,
} from "./constants.js";
import { codePointLength, isSha256Hex, randomBytes, toHex, utf8 } from "./encoding.js";
import { objectHash } from "./hash.js";
import { isPublicKey } from "./keys.js";

export interface MessagePayload {
  protocol: "HMP";
  version: 1;
  type: "message";
  network_id: string;
  nonce: string;
  created_at: string;
  language: string;
  author: {
    display_name: string | null;
    identity_type: IdentityType;
    authorship: Authorship;
  };
  origin: {
    country: string | null;
    region: string | null;
  };
  recipient: {
    type: RecipientType;
    year: number | null;
  };
  category: Category;
  content: string;
  context_note: string | null;
  lineage: LineageField | null;
  author_key: AuthorKeyField | null;
  /** Partner that helped record the message (Section 42.3); required for transcribed messages. */
  assisted_by: { partner_key_id: string } | null;
  consent_version: string;
  moderation_policy_version: string;
}

export interface LineageField {
  scheme: typeof LINEAGE_SCHEME;
  iterations: number;
  tag: string;
  public_label: string | null;
}

export interface AuthorKeyField {
  algorithm: "ed25519";
  public_key: string;
}

export interface ValidationIssue {
  path: string;
  code: string;
  message: string;
}

export type ValidationResult = { ok: true } | { ok: false; issues: ValidationIssue[] };

export const NETWORK_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/;
export const TIMESTAMP_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;
const VERSION_PATTERN = /^[0-9]+\.[0-9]+(?:\.[0-9]+)?$/;

/**
 * Characters forbidden in message text: C0 controls except LF, DEL, C1 controls,
 * and noncharacters. Bidirectional formatting characters are allowed because
 * right-to-left text legitimately uses them; interfaces must render text safely.
 */
// eslint-disable-next-line no-control-regex
const FORBIDDEN_TEXT = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\uFDD0-\uFDEF\uFFFE\uFFFF]/u;
const FORBIDDEN_LINE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029]/u;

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

class Issues {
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

function checkText(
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

/** Validates a canonical message payload. All rules are protocol rules and are mirrored by every verifier. */
export function validateMessagePayload(value: unknown): ValidationResult {
  const issues = new Issues();
  if (!isPlainObject(value)) {
    issues.add("$", "type", "Expected object");
    return issues.result();
  }
  issues.exactKeys("$", value, [
    "protocol",
    "version",
    "type",
    "network_id",
    "nonce",
    "created_at",
    "language",
    "author",
    "origin",
    "recipient",
    "category",
    "content",
    "context_note",
    "lineage",
    "author_key",
    "assisted_by",
    "consent_version",
    "moderation_policy_version",
  ]);
  if (value.protocol !== PROTOCOL) issues.add("$.protocol", "value", "Expected HMP");
  if (value.version !== PROTOCOL_VERSION) issues.add("$.version", "value", "Expected version 1");
  if (value.type !== "message") issues.add("$.type", "value", "Expected message");
  if (typeof value.network_id !== "string" || !NETWORK_ID_PATTERN.test(value.network_id)) {
    issues.add("$.network_id", "format", "Invalid network identifier");
  }
  if (typeof value.nonce !== "string" || !/^[0-9a-f]{32}$/.test(value.nonce)) {
    issues.add("$.nonce", "format", "Nonce must be 32 lowercase hex characters");
  }
  if (!isRfc3339Utc(value.created_at)) issues.add("$.created_at", "format", "Expected RFC 3339 UTC timestamp YYYY-MM-DDTHH:MM:SSZ");
  if (typeof value.language !== "string" || value.language.length > 35 || !LANGUAGE_PATTERN.test(value.language)) {
    issues.add("$.language", "format", "Expected BCP 47 language tag");
  }

  const author = value.author;
  if (!isPlainObject(author)) issues.add("$.author", "type", "Expected object");
  else {
    issues.exactKeys("$.author", author, ["display_name", "identity_type", "authorship"]);
    if (!IDENTITY_TYPES.includes(author.identity_type as IdentityType)) issues.add("$.author.identity_type", "value", "Invalid identity type");
    if (!AUTHORSHIP_TYPES.includes(author.authorship as Authorship)) issues.add("$.author.authorship", "value", "Invalid authorship");
    if (author.identity_type === "anonymous") {
      if (author.display_name !== null) issues.add("$.author.display_name", "value", "Anonymous messages have no display name");
    } else {
      checkText(issues, "$.author.display_name", author.display_name, { min: 1, max: MESSAGE_LIMITS.maxDisplayNameCodePoints, multiline: false });
    }
  }

  const origin = value.origin;
  if (!isPlainObject(origin)) issues.add("$.origin", "type", "Expected object");
  else {
    issues.exactKeys("$.origin", origin, ["country", "region"]);
    if (origin.country !== null && (typeof origin.country !== "string" || !/^[A-Z]{2}$/.test(origin.country))) {
      issues.add("$.origin.country", "format", "Expected ISO 3166-1 alpha-2 code or null");
    }
    if (origin.region !== null) checkText(issues, "$.origin.region", origin.region, { min: 1, max: MESSAGE_LIMITS.maxRegionCodePoints, multiline: false });
  }

  const recipient = value.recipient;
  if (!isPlainObject(recipient)) issues.add("$.recipient", "type", "Expected object");
  else {
    issues.exactKeys("$.recipient", recipient, ["type", "year"]);
    if (!RECIPIENT_TYPES.includes(recipient.type as RecipientType)) issues.add("$.recipient.type", "value", "Invalid recipient type");
    if (recipient.type === "future_year") {
      const createdYear = typeof value.created_at === "string" ? Number(value.created_at.slice(0, 4)) : NaN;
      if (!Number.isSafeInteger(recipient.year) || (recipient.year as number) > MESSAGE_LIMITS.maxRecipientYear) {
        issues.add("$.recipient.year", "value", "Invalid recipient year");
      } else if (!(Number.isFinite(createdYear) && (recipient.year as number) > createdYear)) {
        issues.add("$.recipient.year", "value", "Recipient year must be after the creation year");
      }
    } else if (recipient.year !== null) {
      issues.add("$.recipient.year", "value", "Year must be null for this recipient type");
    }
  }

  if (!CATEGORIES.includes(value.category as Category)) issues.add("$.category", "value", "Invalid category");
  checkText(issues, "$.content", value.content, {
    min: MESSAGE_LIMITS.minContentCodePoints,
    max: MESSAGE_LIMITS.maxContentCodePoints,
    maxBytes: MESSAGE_LIMITS.maxContentBytes,
    multiline: true,
  });
  if (value.context_note !== null) {
    checkText(issues, "$.context_note", value.context_note, { min: 1, max: MESSAGE_LIMITS.maxContextNoteCodePoints, multiline: true });
  }

  const lineage = value.lineage;
  if (lineage !== null) {
    if (!isPlainObject(lineage)) issues.add("$.lineage", "type", "Expected object or null");
    else {
      issues.exactKeys("$.lineage", lineage, ["scheme", "iterations", "tag", "public_label"]);
      if (lineage.scheme !== LINEAGE_SCHEME) issues.add("$.lineage.scheme", "value", "Unsupported lineage scheme");
      if (lineage.iterations !== LINEAGE_ITERATIONS) issues.add("$.lineage.iterations", "value", `Expected ${LINEAGE_ITERATIONS}`);
      if (!isSha256Hex(lineage.tag)) issues.add("$.lineage.tag", "format", "Expected 64 lowercase hex characters");
      if (lineage.public_label !== null) {
        checkText(issues, "$.lineage.public_label", lineage.public_label, { min: 1, max: MESSAGE_LIMITS.maxLineagePublicLabelCodePoints, multiline: false });
      }
    }
  }

  const authorKey = value.author_key;
  if (authorKey !== null) {
    if (!isPlainObject(authorKey)) issues.add("$.author_key", "type", "Expected object or null");
    else {
      issues.exactKeys("$.author_key", authorKey, ["algorithm", "public_key"]);
      if (authorKey.algorithm !== "ed25519") issues.add("$.author_key.algorithm", "value", "Expected ed25519");
      if (!isPublicKey(authorKey.public_key)) issues.add("$.author_key.public_key", "format", "Invalid Ed25519 public key");
    }
  }

  const assisted = value.assisted_by;
  if (assisted !== null) {
    if (!isPlainObject(assisted)) issues.add("$.assisted_by", "type", "Expected object or null");
    else {
      issues.exactKeys("$.assisted_by", assisted, ["partner_key_id"]);
      if (!isSha256Hex(assisted.partner_key_id)) issues.add("$.assisted_by.partner_key_id", "format", "Expected 64 lowercase hex characters");
    }
  }
  if (isPlainObject(author) && author.authorship === "transcribed" && assisted === null) {
    issues.add("$.assisted_by", "value", "Transcribed messages must name the assisting partner");
  }

  for (const field of ["consent_version", "moderation_policy_version"] as const) {
    if (typeof value[field] !== "string" || !VERSION_PATTERN.test(value[field] as string)) {
      issues.add(`$.${field}`, "format", "Expected version string such as 1.0");
    }
  }
  return issues.result();
}

/** message_id = HEX(SHA256(UTF8("HMP:MESSAGE:1") || 0x00 || JCS(payload))). */
export function computeMessageId(payload: MessagePayload): string {
  return objectHash(SEP.MESSAGE, payload);
}

/**
 * Normalizes raw user text before canonicalization (Section 8.5):
 * CRLF/CR to LF, NFC normalization, trimming. Applied once at submission; never during verification.
 */
export function normalizeUserText(text: string): string {
  return text.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

export function generateNonce(): string {
  return toHex(randomBytes(16));
}

export interface MessageDraft {
  networkId: string;
  createdAt?: Date;
  language: string;
  identityType: IdentityType;
  displayName?: string | null;
  authorship: Authorship;
  country?: string | null;
  region?: string | null;
  recipient: { type: RecipientType; year?: number | null };
  category: Category;
  content: string;
  contextNote?: string | null;
  lineage?: LineageField | null;
  authorPublicKey?: string | null;
  /** Key id of the assisting partner (partner-assisted submissions only). */
  assistedByPartnerKeyId?: string | null;
  consentVersion: string;
  moderationPolicyVersion: string;
  nonce?: string;
}

/** Builds a canonical payload from a user draft. The result still must pass validateMessagePayload. */
export function buildMessagePayload(draft: MessageDraft): MessagePayload {
  const text = (v: string | null | undefined): string | null => {
    if (v === null || v === undefined) return null;
    const n = normalizeUserText(v);
    return n.length === 0 ? null : n;
  };
  const line = (v: string | null | undefined): string | null => {
    const n = text(v);
    return n === null ? null : n.replace(/\s+/g, " ");
  };
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    type: "message",
    network_id: draft.networkId,
    nonce: draft.nonce ?? generateNonce(),
    created_at: formatTimestamp(draft.createdAt ?? new Date()),
    language: draft.language,
    author: {
      display_name: draft.identityType === "anonymous" ? null : line(draft.displayName),
      identity_type: draft.identityType,
      authorship: draft.authorship,
    },
    origin: { country: draft.country ?? null, region: line(draft.region) },
    recipient: { type: draft.recipient.type, year: draft.recipient.type === "future_year" ? (draft.recipient.year ?? null) : null },
    category: draft.category,
    content: text(draft.content) ?? "",
    context_note: text(draft.contextNote),
    lineage: draft.lineage ? { ...draft.lineage, public_label: line(draft.lineage.public_label) } : null,
    author_key: draft.authorPublicKey ? { algorithm: "ed25519", public_key: draft.authorPublicKey } : null,
    assisted_by: draft.assistedByPartnerKeyId ? { partner_key_id: draft.assistedByPartnerKeyId } : null,
    consent_version: draft.consentVersion,
    moderation_policy_version: draft.moderationPolicyVersion,
  };
}
