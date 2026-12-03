/**
 * HMP 2 events (docs/specification/HMP-2.md Sections 3 and 4).
 *
 *   event_id = object_hash("HMP:EVENT:2", event)
 *   sig      = sign("HMP:EVENT_SIG:2", event_id_bytes)   by event.author
 *
 * Validity is a local, context-free check (Section 3.6). Relations between events are interpreted elsewhere.
 */

import { AUTHORSHIP_TYPES, CATEGORIES, IDENTITY_TYPES, LINEAGE_ITERATIONS, PROTOCOL, SEP_V2, type Authorship, type Category, type IdentityType, type RecipientType, RECIPIENT_TYPES } from "../constants.js";
import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import { fromHex, isSha256Hex, randomBytes, toHex, utf8 } from "../encoding.js";
import { objectHash } from "../hash.js";
import { canonicalBytes, canonicalize } from "../jcs.js";
import { COMPOSITE, ED25519, isEd25519PublicKey, isPublicKey, keyIdOf, signDomain, verifyDomain, type SignOptions } from "../keys.js";
import { Issues, NETWORK_ID_PATTERN, checkText, isRfc3339Utc, type ValidationIssue } from "../text.js";
import {
  ATTESTATION_CLAIMS,
  EMPTY_SET_ROOT,
  EVENT_KINDS,
  FILTER_REASONS,
  HTTPS_ENDPOINT_PATTERN,
  LINEAGE_SCHEME_V2,
  LOCAL_ENDPOINT_PATTERN,
  PEER_ROLES,
  PEER_STATUSES,
  PUBLIC_NETWORK,
  RETRACTION_REASONS,
  ROTATION_REASONS,
  V2_LIMITS,
  V2_VERSION,
  type EventKind,
} from "./constants.js";
import { checkLetterBody } from "./letter.js";
import { checkKeyPackageBody, checkMlsMessageBody } from "./messaging.js";

export interface Event<B = unknown> {
  protocol: "HMP";
  version: 2;
  network: string;
  kind: EventKind;
  author: string;
  created_at: string;
  nonce: string;
  difficulty: number;
  prev: string | null;
  body: B;
}

export interface SignedEvent<B = unknown> {
  event: Event<B>;
  sig: string;
}

export interface LineageV2 {
  scheme: typeof LINEAGE_SCHEME_V2;
  iterations: number;
  tag: string;
  public_label: string | null;
}

export interface MemoryBody {
  language: string;
  display_name: string | null;
  identity_type: IdentityType;
  authorship: Authorship;
  assisted_by: string | null;
  origin: { country: string | null; region: string | null } | null;
  recipient: { type: RecipientType; year: number | null };
  category: Category;
  content: string;
  context_note: string | null;
  lineage: LineageV2 | null;
}

export interface RetractionBody {
  target: string;
  reason: (typeof RETRACTION_REASONS)[number];
  note: string | null;
}

export interface KeyRotationBody {
  new_key: string;
  reason: (typeof ROTATION_REASONS)[number];
  compromised_since: string | null;
  new_key_sig: string;
}

export interface ManifestBody {
  label: string | null;
  scope: { kinds: EventKind[]; segment_bits: number; segment: number };
  count: number;
  merkle_root: string;
  as_of: string;
}

export interface AttestationBody {
  subject: string;
  claim: (typeof ATTESTATION_CLAIMS)[number];
}

export interface FilterListBody {
  label: string;
  policy: string;
  entries: { id: string; reason: (typeof FILTER_REASONS)[number] }[];
  replaces: string | null;
}

export interface PeerHintBody {
  roles: (typeof PEER_ROLES)[number][];
  endpoints: string[];
  segments: { segment_bits: number; segments: number[] } | null;
  label: string | null;
  region: string | null;
  status: (typeof PEER_STATUSES)[number];
}

const EVENT_FIELDS = ["protocol", "version", "network", "kind", "author", "created_at", "nonce", "difficulty", "prev", "body"] as const;
const LANGUAGE_PATTERN = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;
const NONCE_PATTERN = /^[0-9a-f]{32}$/;
const B64_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Composite signatures (4498 characters) everywhere except the Ed25519 author key of `mls_message` (86). */
function isSignatureText(value: unknown, chars: number): value is string {
  return typeof value === "string" && value.length === chars && B64_PATTERN.test(value);
}

/** The author key type of a kind: Ed25519 for `mls_message`, composite ML-DSA-65 + Ed25519 for every other kind. */
export function authorKeyIsEd25519(kind: unknown): boolean {
  return kind === "mls_message";
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInt(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** True when the array is strictly ascending under the given comparison of JavaScript values. */
function strictlyAscending<T>(values: readonly T[]): boolean {
  for (let i = 1; i < values.length; i++) if (!((values[i - 1] as T) < (values[i] as T))) return false;
  return true;
}

function line(issues: Issues, path: string, value: unknown, max: number, nullable: boolean): void {
  if (nullable && value === null) return;
  checkText(issues, path, value, { min: 1, max, multiline: false });
}

/** event_id = HEX(SHA256("HMP:EVENT:2" || 0x00 || JCS(event))). */
export function computeEventId(event: Event): string {
  return objectHash(SEP_V2.EVENT, event);
}

/** Number of leading zero bits of a hex digest, most significant bit of the first byte first. */
export function leadingZeroBits(idHex: string): number {
  const bytes = fromHex(idHex, 32);
  let n = 0;
  for (const b of bytes) {
    if (b === 0) {
      n += 8;
      continue;
    }
    n += Math.clz32(b) - 24;
    break;
  }
  return n;
}

export function eventByteLength(event: Event): number {
  return canonicalBytes(event).length;
}

export function maxEventBytes(kind: unknown): number {
  if (kind === "filter_list") return V2_LIMITS.maxFilterListEventBytes;
  if (kind === "key_package") return V2_LIMITS.maxKeyPackageEventBytes;
  return kind === "letter" ? V2_LIMITS.maxLetterEventBytes : V2_LIMITS.maxEventBytes;
}

/** key_rotation.new_key_sig = sign("HMP:KEY_LINK:2Q", key_id_bytes(old key)) by the new key. */
export function signKeyLink(newSecretKey: string, oldPublicKey: string, options: SignOptions = {}): string {
  return signDomain(newSecretKey, SEP_V2.KEY_LINK, fromHex(keyIdOf(oldPublicKey), 32), options);
}

function checkMemory(issues: Issues, b: Record<string, unknown>, createdAt: unknown): void {
  issues.exactKeys("$.body", b, ["language", "display_name", "identity_type", "authorship", "assisted_by", "origin", "recipient", "category", "content", "context_note", "lineage"]);
  if (typeof b.language !== "string" || b.language.length > 35 || !LANGUAGE_PATTERN.test(b.language)) issues.add("$.body.language", "format", "Expected BCP 47 language tag");
  if (!IDENTITY_TYPES.includes(b.identity_type as IdentityType)) issues.add("$.body.identity_type", "value", "Invalid identity type");
  if (b.identity_type === "anonymous") {
    if (b.display_name !== null) issues.add("$.body.display_name", "value", "Anonymous memories have no display name");
  } else {
    line(issues, "$.body.display_name", b.display_name, V2_LIMITS.maxDisplayNameCodePoints, false);
  }
  if (!AUTHORSHIP_TYPES.includes(b.authorship as Authorship)) issues.add("$.body.authorship", "value", "Invalid authorship");
  if (b.assisted_by !== null && !isPublicKey(b.assisted_by)) issues.add("$.body.assisted_by", "format", "Expected composite public key or null");
  if (b.authorship === "transcribed" && b.assisted_by === null) issues.add("$.body.assisted_by", "value", "Transcribed memories name who assisted");

  const origin = b.origin;
  if (origin !== null) {
    if (!isObject(origin)) issues.add("$.body.origin", "type", "Expected object or null");
    else {
      issues.exactKeys("$.body.origin", origin, ["country", "region"]);
      if (origin.country !== null && (typeof origin.country !== "string" || !/^[A-Z]{2}$/.test(origin.country))) issues.add("$.body.origin.country", "format", "Expected ISO 3166-1 alpha-2 code or null");
      line(issues, "$.body.origin.region", origin.region, V2_LIMITS.maxRegionCodePoints, true);
      if (origin.country === null && origin.region === null) issues.add("$.body.origin", "value", "Use null instead of an empty origin");
    }
  }

  const recipient = b.recipient;
  if (!isObject(recipient)) issues.add("$.body.recipient", "type", "Expected object");
  else {
    issues.exactKeys("$.body.recipient", recipient, ["type", "year"]);
    if (!RECIPIENT_TYPES.includes(recipient.type as RecipientType)) issues.add("$.body.recipient.type", "value", "Invalid recipient type");
    if (recipient.type === "future_year") {
      const createdYear = typeof createdAt === "string" ? Number(createdAt.slice(0, 4)) : NaN;
      if (!isInt(recipient.year, 1, V2_LIMITS.maxRecipientYear)) issues.add("$.body.recipient.year", "value", "Invalid recipient year");
      else if (!(Number.isFinite(createdYear) && recipient.year > createdYear)) issues.add("$.body.recipient.year", "value", "Recipient year must be after the creation year");
    } else if (recipient.year !== null) {
      issues.add("$.body.recipient.year", "value", "Year must be null for this recipient type");
    }
  }

  if (!CATEGORIES.includes(b.category as Category)) issues.add("$.body.category", "value", "Invalid category");
  checkText(issues, "$.body.content", b.content, {
    min: V2_LIMITS.minContentCodePoints,
    max: V2_LIMITS.maxContentCodePoints,
    maxBytes: V2_LIMITS.maxContentBytes,
    multiline: true,
  });
  if (b.context_note !== null) checkText(issues, "$.body.context_note", b.context_note, { min: 1, max: V2_LIMITS.maxContextNoteCodePoints, multiline: true });

  const lineage = b.lineage;
  if (lineage !== null) {
    if (!isObject(lineage)) issues.add("$.body.lineage", "type", "Expected object or null");
    else {
      issues.exactKeys("$.body.lineage", lineage, ["scheme", "iterations", "tag", "public_label"]);
      if (lineage.scheme !== LINEAGE_SCHEME_V2) issues.add("$.body.lineage.scheme", "value", "Unsupported lineage scheme");
      if (lineage.iterations !== LINEAGE_ITERATIONS) issues.add("$.body.lineage.iterations", "value", `Expected ${LINEAGE_ITERATIONS}`);
      if (!isSha256Hex(lineage.tag)) issues.add("$.body.lineage.tag", "format", "Expected 64 lowercase hex characters");
      line(issues, "$.body.lineage.public_label", lineage.public_label, V2_LIMITS.maxLineageLabelCodePoints, true);
    }
  }
}

function checkRetraction(issues: Issues, b: Record<string, unknown>): void {
  issues.exactKeys("$.body", b, ["target", "reason", "note"]);
  if (!isSha256Hex(b.target)) issues.add("$.body.target", "format", "Expected event identifier");
  if (!RETRACTION_REASONS.includes(b.reason as never)) issues.add("$.body.reason", "value", "Invalid reason");
  line(issues, "$.body.note", b.note, V2_LIMITS.maxRetractionNoteCodePoints, true);
}

function checkKeyRotation(issues: Issues, b: Record<string, unknown>, author: unknown): void {
  issues.exactKeys("$.body", b, ["new_key", "reason", "compromised_since", "new_key_sig"]);
  if (!isPublicKey(b.new_key)) issues.add("$.body.new_key", "format", "Invalid composite public key");
  else if (b.new_key === author) issues.add("$.body.new_key", "value", "The new key must differ from the author key");
  if (!ROTATION_REASONS.includes(b.reason as never)) issues.add("$.body.reason", "value", "Invalid reason");
  if (b.reason === "compromise") {
    if (!isRfc3339Utc(b.compromised_since)) issues.add("$.body.compromised_since", "format", "Required RFC 3339 UTC timestamp for a compromise");
  } else if (b.compromised_since !== null) {
    issues.add("$.body.compromised_since", "value", "Must be null unless the reason is compromise");
  }
  if (!isSignatureText(b.new_key_sig, COMPOSITE.signatureChars)) issues.add("$.body.new_key_sig", "format", "Expected base64url signature");
  else if (isPublicKey(b.new_key) && isPublicKey(author) && !verifyDomain(b.new_key, b.new_key_sig, SEP_V2.KEY_LINK, fromHex(keyIdOf(author), 32))) {
    issues.add("$.body.new_key_sig", "signature", "The new key did not accept the link");
  }
}

function checkKindList(issues: Issues, path: string, kinds: unknown): void {
  if (!Array.isArray(kinds) || kinds.length === 0) return issues.add(path, "type", "Expected a non-empty array of kinds");
  if (!kinds.every((k) => EVENT_KINDS.includes(k as EventKind))) issues.add(path, "value", "Unknown kind");
  else if (!strictlyAscending(kinds as string[])) issues.add(path, "order", "Kinds must be distinct and sorted");
}

function checkManifest(issues: Issues, b: Record<string, unknown>): void {
  issues.exactKeys("$.body", b, ["label", "scope", "count", "merkle_root", "as_of"]);
  line(issues, "$.body.label", b.label, V2_LIMITS.maxManifestLabelCodePoints, true);
  const scope = b.scope;
  if (!isObject(scope)) issues.add("$.body.scope", "type", "Expected object");
  else {
    issues.exactKeys("$.body.scope", scope, ["kinds", "segment_bits", "segment"]);
    checkKindList(issues, "$.body.scope.kinds", scope.kinds);
    if (!isInt(scope.segment_bits, 0, V2_LIMITS.maxSegmentBits)) issues.add("$.body.scope.segment_bits", "value", "Expected 0..16");
    else if (!isInt(scope.segment, 0, 2 ** scope.segment_bits - 1)) issues.add("$.body.scope.segment", "value", "Segment out of range");
  }
  if (!isInt(b.count, 0, Number.MAX_SAFE_INTEGER)) issues.add("$.body.count", "value", "Expected a non-negative integer");
  if (!isSha256Hex(b.merkle_root)) issues.add("$.body.merkle_root", "format", "Expected 64 lowercase hex characters");
  else if (b.count === 0 && b.merkle_root !== EMPTY_SET_ROOT) issues.add("$.body.merkle_root", "value", "An empty set has the empty-tree root");
  if (!isRfc3339Utc(b.as_of)) issues.add("$.body.as_of", "format", "Expected RFC 3339 UTC timestamp");
}

function checkAttestation(issues: Issues, b: Record<string, unknown>): void {
  issues.exactKeys("$.body", b, ["subject", "claim"]);
  if (!isSha256Hex(b.subject)) issues.add("$.body.subject", "format", "Expected identifier");
  if (!ATTESTATION_CLAIMS.includes(b.claim as never)) issues.add("$.body.claim", "value", "Invalid claim");
}

function checkFilterList(issues: Issues, b: Record<string, unknown>): void {
  issues.exactKeys("$.body", b, ["label", "policy", "entries", "replaces"]);
  line(issues, "$.body.label", b.label, V2_LIMITS.maxFilterLabelCodePoints, false);
  checkText(issues, "$.body.policy", b.policy, { min: 1, max: V2_LIMITS.maxFilterPolicyCodePoints, multiline: true });
  if (!Array.isArray(b.entries) || b.entries.length > V2_LIMITS.maxFilterEntries) issues.add("$.body.entries", "type", "Expected an array of at most 2000 entries");
  else {
    const ids: string[] = [];
    b.entries.forEach((e, i) => {
      const p = `$.body.entries[${i}]`;
      if (!isObject(e)) return issues.add(p, "type", "Expected object");
      issues.exactKeys(p, e, ["id", "reason"]);
      if (!isSha256Hex(e.id)) issues.add(`${p}.id`, "format", "Expected identifier");
      else ids.push(e.id);
      if (!FILTER_REASONS.includes(e.reason as never)) issues.add(`${p}.reason`, "value", "Invalid reason");
    });
    if (ids.length === b.entries.length && !strictlyAscending(ids)) issues.add("$.body.entries", "order", "Entries must have distinct identifiers sorted ascending");
  }
  if (b.replaces !== null && !isSha256Hex(b.replaces)) issues.add("$.body.replaces", "format", "Expected identifier or null");
}

export function isEndpointV2(value: unknown, network: unknown): value is string {
  if (typeof value !== "string" || value.length > V2_LIMITS.maxEndpointLength) return false;
  if (HTTPS_ENDPOINT_PATTERN.test(value)) return true;
  return network !== PUBLIC_NETWORK && LOCAL_ENDPOINT_PATTERN.test(value);
}

function checkPeerHint(issues: Issues, b: Record<string, unknown>, network: unknown): void {
  issues.exactKeys("$.body", b, ["roles", "endpoints", "segments", "label", "region", "status"]);
  const roles = b.roles;
  if (!Array.isArray(roles) || roles.length === 0 || !roles.every((r) => PEER_ROLES.includes(r as never))) issues.add("$.body.roles", "value", "Expected a non-empty array of roles");
  else if (!strictlyAscending(roles as string[])) issues.add("$.body.roles", "order", "Roles must be distinct and sorted");
  const endpoints = b.endpoints;
  if (!Array.isArray(endpoints) || endpoints.length > V2_LIMITS.maxEndpoints) issues.add("$.body.endpoints", "type", "Expected at most 5 endpoints");
  else {
    endpoints.forEach((u, i) => {
      if (!isEndpointV2(u, network)) issues.add(`$.body.endpoints[${i}]`, "format", "Invalid endpoint URL");
    });
    if (new Set(endpoints).size !== endpoints.length) issues.add("$.body.endpoints", "duplicate", "Endpoints must be distinct");
  }
  const segs = b.segments;
  if (segs !== null) {
    if (!isObject(segs)) issues.add("$.body.segments", "type", "Expected object or null");
    else {
      issues.exactKeys("$.body.segments", segs, ["segment_bits", "segments"]);
      if (!isInt(segs.segment_bits, 1, V2_LIMITS.maxSegmentBits)) issues.add("$.body.segments.segment_bits", "value", "Expected 1..16");
      else if (!Array.isArray(segs.segments) || segs.segments.length === 0 || !segs.segments.every((s) => isInt(s, 0, 2 ** (segs.segment_bits as number) - 1))) {
        issues.add("$.body.segments.segments", "value", "Expected a non-empty array of segments in range");
      } else if (!strictlyAscending(segs.segments as number[])) issues.add("$.body.segments.segments", "order", "Segments must be distinct and sorted");
    }
  }
  line(issues, "$.body.label", b.label, V2_LIMITS.maxPeerLabelCodePoints, true);
  line(issues, "$.body.region", b.region, V2_LIMITS.maxRegionCodePoints, true);
  if (!PEER_STATUSES.includes(b.status as never)) issues.add("$.body.status", "value", "Invalid status");
}

/** Structural and body rules of an event (Section 3.6 items 1–2). Does not check size, difficulty or the signature. */
export function validateEventShape(value: unknown): ValidationIssue[] {
  const issues = new Issues();
  if (!isObject(value)) {
    issues.add("$", "type", "Expected object");
    return issues.list;
  }
  issues.exactKeys("$", value, EVENT_FIELDS);
  if (value.protocol !== PROTOCOL) issues.add("$.protocol", "value", "Expected HMP");
  if (value.version !== V2_VERSION) issues.add("$.version", "value", "Expected version 2");
  if (typeof value.network !== "string" || !NETWORK_ID_PATTERN.test(value.network)) issues.add("$.network", "format", "Invalid network name");
  if (!EVENT_KINDS.includes(value.kind as EventKind)) issues.add("$.kind", "value", "Unknown kind");
  if (authorKeyIsEd25519(value.kind)) {
    if (!isEd25519PublicKey(value.author)) issues.add("$.author", "format", "Invalid Ed25519 public key");
  } else if (!isPublicKey(value.author)) issues.add("$.author", "format", "Invalid composite public key");
  if (!isRfc3339Utc(value.created_at)) issues.add("$.created_at", "format", "Expected RFC 3339 UTC timestamp YYYY-MM-DDTHH:MM:SSZ");
  if (typeof value.nonce !== "string" || !NONCE_PATTERN.test(value.nonce)) issues.add("$.nonce", "format", "Nonce must be 32 lowercase hex characters");
  if (!isInt(value.difficulty, 0, V2_LIMITS.maxDifficulty)) issues.add("$.difficulty", "value", "Expected an integer 0..64");
  if (value.prev !== null && !isSha256Hex(value.prev)) issues.add("$.prev", "format", "Expected event identifier or null");
  const body = value.body;
  if (!isObject(body)) issues.add("$.body", "type", "Expected object");
  else {
    switch (value.kind) {
      case "memory":
        checkMemory(issues, body, value.created_at);
        break;
      case "retraction":
        checkRetraction(issues, body);
        break;
      case "key_rotation":
        checkKeyRotation(issues, body, value.author);
        break;
      case "manifest":
        checkManifest(issues, body);
        break;
      case "attestation":
        checkAttestation(issues, body);
        break;
      case "filter_list":
        checkFilterList(issues, body);
        break;
      case "peer_hint":
        checkPeerHint(issues, body, value.network);
        break;
      case "letter":
        checkLetterBody(issues, body, value.created_at);
        if (value.prev !== null) issues.add("$.prev", "value", "Letters are never linked to other events");
        break;
      case "key_package":
        checkKeyPackageBody(issues, body, value.created_at, (u) => isEndpointV2(u, value.network));
        if (value.prev !== null) issues.add("$.prev", "value", "Key packages are never linked to other events");
        break;
      case "mls_message":
        checkMlsMessageBody(issues, body, value.created_at);
        if (value.prev !== null) issues.add("$.prev", "value", "Messages are never linked to other events");
        break;
    }
  }
  return issues.list;
}

export type EventVerification<B = unknown> =
  | { ok: true; id: string; event: Event<B> }
  | { ok: false; id: string | null; issues: ValidationIssue[] };

/** Full validity of a signed event (Section 3.6). Never throws. */
export function verifySignedEvent<B = unknown>(signed: unknown, expectedNetwork?: string): EventVerification<B> {
  const issues = new Issues();
  if (!isObject(signed)) {
    issues.add("$", "type", "Expected { event, sig }");
    return { ok: false, id: null, issues: issues.list };
  }
  issues.exactKeys("$envelope", signed, ["event", "sig"]);
  const shape = validateEventShape(signed.event);
  issues.list.push(...shape);
  if (!isSignatureText(signed.sig, authorKeyIsEd25519(isObject(signed.event) ? signed.event.kind : undefined) ? ED25519.signatureChars : COMPOSITE.signatureChars)) issues.add("$envelope.sig", "format", "Expected base64url signature");
  if (shape.length > 0 || issues.list.length > 0) return { ok: false, id: null, issues: issues.list };
  const event = signed.event as Event<B>;
  let id: string;
  try {
    if (eventByteLength(event) > maxEventBytes(event.kind)) {
      issues.add("$", "size", "Event too large");
      return { ok: false, id: null, issues: issues.list };
    }
    id = computeEventId(event);
  } catch {
    issues.add("$", "encoding", "Event cannot be canonicalized");
    return { ok: false, id: null, issues: issues.list };
  }
  if (expectedNetwork !== undefined && event.network !== expectedNetwork) issues.add("$.network", "network_mismatch", "Event belongs to another network");
  if (leadingZeroBits(id) < event.difficulty) issues.add("$.difficulty", "difficulty", "Identifier does not meet the stated difficulty");
  if (!verifyDomain(event.author, signed.sig as string, SEP_V2.EVENT_SIG, fromHex(id, 32))) issues.add("$envelope.sig", "signature", "Signature does not verify");
  return issues.list.length === 0 ? { ok: true, id, event } : { ok: false, id, issues: issues.list };
}

export interface EventDraft<B> {
  network: string;
  kind: EventKind;
  body: B;
  createdAt?: string;
  prev?: string | null;
  difficulty?: number;
  /** Starting nonce; mining increments it as a 128-bit counter. Random when omitted. */
  nonce?: string;
  /** Deterministic ML-DSA signing, for reproducible test vectors only. */
  deterministic?: boolean;
}

/**
 * Proof of work without re-encoding the event on every attempt. The JCS encoding is computed once; the nonce is the
 * last top-level key that precedes only prev, protocol and version, and always has 32 characters, so the bytes before
 * and after it never change. The SHA-256 state over the separator and the bytes before the nonce is kept, and each
 * attempt hashes only the nonce and the short rest. The identifiers are exactly those of computeEventId.
 */
function eventMiner(event: Event<unknown>): ((nonce: string) => string) | null {
  const text = canonicalize(event);
  const marker = `"nonce":"${event.nonce}"`;
  const at = text.lastIndexOf(marker);
  if (at < 0 || event.nonce.length !== 32) return null;
  const head = utf8(text.slice(0, at + '"nonce":"'.length));
  const tail = utf8(text.slice(at + marker.length - 1));
  const mid = nobleSha256.create().update(utf8(SEP_V2.EVENT)).update(new Uint8Array([0])).update(head);
  return (nonce) => toHex(mid.clone().update(utf8(nonce)).update(tail).digest());
}

function incrementNonce(nonce: string): string {
  const bytes = fromHex(nonce, 16);
  for (let i = 15; i >= 0; i--) {
    bytes[i] = (bytes[i]! + 1) & 0xff;
    if (bytes[i] !== 0) break;
  }
  return toHex(bytes);
}

/** Builds, mines (to the requested difficulty) and signs an event. The caller should still verify the result. */
export function createEvent<B>(draft: EventDraft<B>, secretKey: string, publicKey: string): { id: string; signed: SignedEvent<B> } {
  const difficulty = draft.difficulty ?? 0;
  const event: Event<B> = {
    protocol: PROTOCOL,
    version: V2_VERSION,
    network: draft.network,
    kind: draft.kind,
    author: publicKey,
    created_at: draft.createdAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    nonce: draft.nonce ?? toHex(randomBytes(16)),
    difficulty,
    prev: draft.prev ?? null,
    body: draft.body,
  };
  const mine = eventMiner(event) ?? ((n: string) => computeEventId({ ...event, nonce: n }));
  let id = mine(event.nonce);
  while (leadingZeroBits(id) < difficulty) {
    event.nonce = incrementNonce(event.nonce);
    id = mine(event.nonce);
  }
  if (computeEventId(event) !== id) throw new Error("internal error: mined identifier differs");
  return { id, signed: { event, sig: signDomain(secretKey, SEP_V2.EVENT_SIG, fromHex(id, 32), { deterministic: draft.deterministic }) } };
}

export interface MiningOptions {
  /** Hash attempts between pauses. */
  chunk?: number;
  /** Called between chunks so that a single-threaded runtime (for example a phone app) stays responsive. */
  pause?: (attempts: number) => Promise<void>;
  /** Mining stops with an error when this signal is aborted. */
  signal?: { readonly aborted: boolean };
}

/**
 * Same result as createEvent (same draft and nonce give the same event), but mines in chunks and awaits `pause`
 * between them. It changes no protocol rule; it only lets clients without background threads compute proof of work.
 */
export async function createEventAsync<B>(draft: EventDraft<B>, secretKey: string, publicKey: string, options: MiningOptions = {}): Promise<{ id: string; signed: SignedEvent<B> }> {
  const chunk = Math.max(1, Math.floor(options.chunk ?? 2000));
  const pause = options.pause ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const difficulty = draft.difficulty ?? 0;
  const event: Event<B> = {
    protocol: PROTOCOL,
    version: V2_VERSION,
    network: draft.network,
    kind: draft.kind,
    author: publicKey,
    created_at: draft.createdAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    nonce: draft.nonce ?? toHex(randomBytes(16)),
    difficulty,
    prev: draft.prev ?? null,
    body: draft.body,
  };
  const mine = eventMiner(event) ?? ((n: string) => computeEventId({ ...event, nonce: n }));
  let id = mine(event.nonce);
  let attempts = 1;
  while (leadingZeroBits(id) < difficulty) {
    if (attempts % chunk === 0) {
      await pause(attempts);
      if (options.signal?.aborted) throw new Error("mining aborted");
    }
    event.nonce = incrementNonce(event.nonce);
    id = mine(event.nonce);
    attempts++;
  }
  if (computeEventId(event) !== id) throw new Error("internal error: mined identifier differs");
  return { id, signed: { event, sig: signDomain(secretKey, SEP_V2.EVENT_SIG, fromHex(id, 32), { deterministic: draft.deterministic }) } };
}

/** Exact JCS bytes of a signed event, as stored in archives (Section 9.2). */
export function signedEventBytes(signed: SignedEvent): Uint8Array {
  return canonicalBytes(signed);
}

