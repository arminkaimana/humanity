/**
 * Participant enrollment records (Specification Section 49, PROTOCOL.md Section 8.1).
 *
 * Self-signed records by which independent operators offer to serve the network:
 *
 *   witness_candidacy      a candidate Witness publishes its key, endpoint and public description;
 *   guardian_announcement  a Guardian optionally lists itself (and its mirror) as a discovery hint;
 *   availability_receipt   a Guardian states which head it holds and verified.
 *
 * Every record is { record, signatures: [ { key_id, signature } ] } with exactly one signature by the record's own
 * public_key: signature = sign(SEP, JCS(record)). The signature proves possession of the key and nothing more.
 * Enrollment never grants authority: a Witness key becomes authorized only through a governance transition
 * signed by the current Witness quorum and accepted by the new key (Section 13.2).
 */

import { PROTOCOL, PROTOCOL_VERSION, SEP } from "./constants.js";
import { isSha256Hex } from "./encoding.js";
import { canonicalBytes } from "./jcs.js";
import { isPublicKey, keyIdOf, signDomain, verifyDomain } from "./keys.js";
import { Issues, NETWORK_ID_PATTERN, checkText, isRfc3339Utc, type ValidationIssue } from "./payload.js";
import type { SignedRecord } from "./records.js";

export const ENROLLMENT_LIMITS = {
  maxUrlLength: 300,
  maxFingerprintUrls: 5,
  maxNameCodePoints: 100,
  maxProviderCodePoints: 100,
  maxContactCodePoints: 200,
  maxConflictsCodePoints: 1000,
  maxLabelCodePoints: 64,
  maxRegionCodePoints: 100,
} as const;

export const ORGANIZATION_TYPES = ["university", "library_or_archive", "nonprofit", "technical_organization", "company", "public_institution", "individual", "other"] as const;
export const GUARDIAN_KINDS = ["full", "mirror", "offline"] as const;
export const ENROLLMENT_STATUSES = ["active", "withdrawn"] as const;

/**
 * Endpoint URLs: https with a DNS name or IPv4 host, optional port and path, no query, fragment or credentials.
 * Plain http is allowed only for localhost and 127.0.0.1 (local development and tests).
 */
export const ENDPOINT_URL_PATTERN = /^(?:https:\/\/[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|http:\/\/(?:localhost|127\.0\.0\.1))(?::[0-9]{1,5})?(?:\/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*$/;
/** ISO 3166-1 alpha-2 code, upper case. */
export const JURISDICTION_PATTERN = /^[A-Z]{2}$/;

export interface WitnessCandidacy {
  protocol: "HMP";
  version: 1;
  type: "witness_candidacy";
  network_id: string;
  public_key: string;
  /** Base URL serving /v1/witness/status, /v1/witness/proposals and /v1/witness/certificates. */
  endpoint: string;
  operator: {
    /** Public name of the organization or a pseudonym; null to stay unnamed. */
    name: string | null;
    organization_type: (typeof ORGANIZATION_TYPES)[number];
    jurisdiction: string;
    infrastructure_provider: string;
  };
  /** Places outside the project's control where the operator published this key's key_id (Specification 9.2, onboarding Section 6). */
  fingerprint_urls: string[];
  /** Public contact channel for the network (an address or URL the operator chooses), or null. */
  contact: string | null;
  /** Declared conflicts of interest with the publisher, other Witnesses, moderation operators or the founder; "none" if none. */
  conflicts: string;
  status: (typeof ENROLLMENT_STATUSES)[number];
  created_at: string;
}

export interface GuardianAnnouncement {
  protocol: "HMP";
  version: 1;
  type: "guardian_announcement";
  network_id: string;
  public_key: string;
  kind: (typeof GUARDIAN_KINDS)[number];
  /** Public read API of the mirror, or null for private and offline Guardians. */
  endpoint: string | null;
  label: string | null;
  /** Coarse region chosen by the operator (never a precise location), or null. */
  region: string | null;
  status: (typeof ENROLLMENT_STATUSES)[number];
  created_at: string;
}

export interface AvailabilityReceipt {
  protocol: "HMP";
  version: 1;
  type: "availability_receipt";
  network_id: string;
  public_key: string;
  /** Highest height held and verified from genesis (0 when only the genesis manifest is held). */
  head_height: number;
  /** Block hash at head_height, or the genesis hash at height 0. */
  head_hash: string;
  /** False when the Guardian holds tombstones in place of some content (a redacted replica, Section 36.7). */
  complete: boolean;
  checked_at: string;
}

export type EnrollmentRecord = WitnessCandidacy | GuardianAnnouncement | AvailabilityReceipt;

const CANDIDACY_FIELDS = ["protocol", "version", "type", "network_id", "public_key", "endpoint", "operator", "fingerprint_urls", "contact", "conflicts", "status", "created_at"] as const;
const OPERATOR_FIELDS = ["name", "organization_type", "jurisdiction", "infrastructure_provider"] as const;
const ANNOUNCEMENT_FIELDS = ["protocol", "version", "type", "network_id", "public_key", "kind", "endpoint", "label", "region", "status", "created_at"] as const;
const RECEIPT_FIELDS = ["protocol", "version", "type", "network_id", "public_key", "head_height", "head_hash", "complete", "checked_at"] as const;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function isEndpointUrl(value: unknown): value is string {
  return typeof value === "string" && value.length <= ENROLLMENT_LIMITS.maxUrlLength && ENDPOINT_URL_PATTERN.test(value);
}

function header(issues: Issues, r: Record<string, unknown>, type: string): void {
  if (r.protocol !== PROTOCOL) issues.add("record.protocol", "invalid", "Expected HMP");
  if (r.version !== PROTOCOL_VERSION) issues.add("record.version", "invalid", "Expected version 1");
  if (r.type !== type) issues.add("record.type", "invalid", `Expected ${type}`);
  if (typeof r.network_id !== "string" || !NETWORK_ID_PATTERN.test(r.network_id)) issues.add("record.network_id", "invalid", "Invalid network identifier");
  if (!isPublicKey(r.public_key)) issues.add("record.public_key", "invalid", "Invalid Ed25519 public key");
}

function optionalLine(issues: Issues, path: string, value: unknown, max: number): void {
  if (value !== null) checkText(issues, path, value, { min: 1, max, multiline: false });
}

function validateRecordShape(r: unknown): ValidationIssue[] {
  const issues = new Issues();
  if (!isObject(r)) {
    issues.add("record", "type", "Expected object");
    return issues.list;
  }
  if (r.type === "witness_candidacy") {
    issues.exactKeys("record", r, CANDIDACY_FIELDS);
    header(issues, r, "witness_candidacy");
    if (!isEndpointUrl(r.endpoint)) issues.add("record.endpoint", "invalid", "Endpoint must be an https URL without query or fragment");
    if (!isObject(r.operator)) issues.add("record.operator", "type", "Expected object");
    else {
      const o = r.operator;
      issues.exactKeys("record.operator", o, OPERATOR_FIELDS);
      optionalLine(issues, "record.operator.name", o.name, ENROLLMENT_LIMITS.maxNameCodePoints);
      if (!(ORGANIZATION_TYPES as readonly unknown[]).includes(o.organization_type)) issues.add("record.operator.organization_type", "invalid", "Unknown organization type");
      if (typeof o.jurisdiction !== "string" || !JURISDICTION_PATTERN.test(o.jurisdiction)) issues.add("record.operator.jurisdiction", "invalid", "Expected an ISO 3166-1 alpha-2 code");
      checkText(issues, "record.operator.infrastructure_provider", o.infrastructure_provider, { min: 1, max: ENROLLMENT_LIMITS.maxProviderCodePoints, multiline: false });
    }
    if (!Array.isArray(r.fingerprint_urls) || r.fingerprint_urls.length > ENROLLMENT_LIMITS.maxFingerprintUrls) {
      issues.add("record.fingerprint_urls", "invalid", `Expected at most ${ENROLLMENT_LIMITS.maxFingerprintUrls} URLs`);
    } else {
      r.fingerprint_urls.forEach((u, i) => {
        if (!isEndpointUrl(u)) issues.add(`record.fingerprint_urls[${i}]`, "invalid", "Expected an https URL");
      });
      if (new Set(r.fingerprint_urls).size !== r.fingerprint_urls.length) issues.add("record.fingerprint_urls", "duplicate", "Duplicate URL");
    }
    optionalLine(issues, "record.contact", r.contact, ENROLLMENT_LIMITS.maxContactCodePoints);
    checkText(issues, "record.conflicts", r.conflicts, { min: 1, max: ENROLLMENT_LIMITS.maxConflictsCodePoints, multiline: false });
    if (!(ENROLLMENT_STATUSES as readonly unknown[]).includes(r.status)) issues.add("record.status", "invalid", "Expected active or withdrawn");
    if (!isRfc3339Utc(r.created_at)) issues.add("record.created_at", "invalid", "Expected an RFC 3339 UTC timestamp");
  } else if (r.type === "guardian_announcement") {
    issues.exactKeys("record", r, ANNOUNCEMENT_FIELDS);
    header(issues, r, "guardian_announcement");
    if (!(GUARDIAN_KINDS as readonly unknown[]).includes(r.kind)) issues.add("record.kind", "invalid", "Expected full, mirror or offline");
    if (r.endpoint !== null && !isEndpointUrl(r.endpoint)) issues.add("record.endpoint", "invalid", "Endpoint must be null or an https URL");
    if (r.kind === "offline" && r.endpoint !== null) issues.add("record.endpoint", "invalid", "An offline Guardian has no endpoint");
    optionalLine(issues, "record.label", r.label, ENROLLMENT_LIMITS.maxLabelCodePoints);
    optionalLine(issues, "record.region", r.region, ENROLLMENT_LIMITS.maxRegionCodePoints);
    if (!(ENROLLMENT_STATUSES as readonly unknown[]).includes(r.status)) issues.add("record.status", "invalid", "Expected active or withdrawn");
    if (!isRfc3339Utc(r.created_at)) issues.add("record.created_at", "invalid", "Expected an RFC 3339 UTC timestamp");
  } else if (r.type === "availability_receipt") {
    issues.exactKeys("record", r, RECEIPT_FIELDS);
    header(issues, r, "availability_receipt");
    if (!Number.isSafeInteger(r.head_height) || (r.head_height as number) < 0) issues.add("record.head_height", "invalid", "Expected a non-negative safe integer");
    if (!isSha256Hex(r.head_hash)) issues.add("record.head_hash", "invalid", "Expected lowercase SHA-256 hex");
    if (typeof r.complete !== "boolean") issues.add("record.complete", "type", "Expected boolean");
    if (!isRfc3339Utc(r.checked_at)) issues.add("record.checked_at", "invalid", "Expected an RFC 3339 UTC timestamp");
  } else {
    issues.add("record.type", "invalid", "Unknown enrollment record type");
  }
  return issues.list;
}

const separatorFor = (type: unknown) => (type === "availability_receipt" ? SEP.AVAILABILITY : SEP.ENROLLMENT);

export function signEnrollment<T extends EnrollmentRecord>(record: T, secretKey: string): SignedRecord<T> {
  return { record, signatures: [{ key_id: keyIdOf(record.public_key), signature: signDomain(secretKey, separatorFor(record.type), canonicalBytes(record)) }] };
}

/**
 * Verifies the shape of an enrollment record and its single self-signature.
 * Pass networkId to also require a specific network.
 */
export function verifyEnrollment(signed: unknown, networkId?: string): { ok: true; record: EnrollmentRecord; key_id: string } | { ok: false; issues: ValidationIssue[] } {
  const issues: ValidationIssue[] = [];
  if (!isObject(signed) || Object.keys(signed).sort().join(",") !== "record,signatures") return { ok: false, issues: [{ path: "", code: "invalid", message: "Expected { record, signatures }" }] };
  issues.push(...validateRecordShape(signed.record));
  if (issues.length) return { ok: false, issues };
  const r = signed.record as unknown as EnrollmentRecord;
  if (networkId !== undefined && r.network_id !== networkId) return { ok: false, issues: [{ path: "record.network_id", code: "wrong_network", message: `Record is for ${r.network_id}, not ${networkId}` }] };
  const sigs = signed.signatures;
  const keyId = keyIdOf(r.public_key);
  if (!Array.isArray(sigs) || sigs.length !== 1 || !isObject(sigs[0]) || Object.keys(sigs[0]).sort().join(",") !== "key_id,signature") {
    return { ok: false, issues: [{ path: "signatures", code: "invalid", message: "Expected exactly one signature" }] };
  }
  const s = sigs[0] as { key_id: unknown; signature: unknown };
  if (s.key_id !== keyId || typeof s.signature !== "string" || !verifyDomain(r.public_key, s.signature, separatorFor(r.type), canonicalBytes(r))) {
    return { ok: false, issues: [{ path: "signatures[0]", code: "bad_signature", message: "Signature does not verify with the record's public key" }] };
  }
  return { ok: true, record: r, key_id: keyId };
}
