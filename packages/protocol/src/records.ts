/**
 * Signed governance-authorized records: suppression notices (36.4), collection manifests (41.3),
 * Era Context Archive releases (38.4), partner authorizations (42.3).
 *
 * signature input = UTF8(separator) || 0x00 || JCS(record)
 */

import { PROTOCOL, PROTOCOL_VERSION, SEP, type DomainSeparator } from "./constants.js";
import { isSha256Hex } from "./encoding.js";
import { objectHash } from "./hash.js";
import { canonicalBytes } from "./jcs.js";
import { countValidSignatures, type KeySignature } from "./governance.js";
import { keyIdOf, signDomain } from "./keys.js";
import { NETWORK_ID_PATTERN, isRfc3339Utc } from "./payload.js";

export interface SignedRecord<T> {
  record: T;
  signatures: KeySignature[];
}

export function signRecord<T>(separator: DomainSeparator, record: T, secretKey: string, publicKey: string): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, separator, canonicalBytes(record)) };
}

export function countRecordSignatures<T>(separator: DomainSeparator, signed: SignedRecord<T>, authorizedKeys: readonly string[]): number {
  return countValidSignatures(signed.signatures, authorizedKeys, separator, canonicalBytes(signed.record));
}

export function recordHash<T>(separator: DomainSeparator, record: T): string {
  return objectHash(separator, record);
}

export interface SuppressionNotice {
  protocol: "HMP";
  version: 1;
  type: "suppression_notice";
  network_id: string;
  notice_id: string;
  message_id: string;
  block_hash: string;
  scope: "interface" | "distribution";
  reason_code: string;
  legal_basis_reference: string | null;
  issued_at: string;
  epoch: number;
}

export function validateSuppressionNotice(n: SuppressionNotice): string[] {
  const e: string[] = [];
  if (n.protocol !== PROTOCOL || n.version !== PROTOCOL_VERSION || n.type !== "suppression_notice") e.push("kind");
  if (!NETWORK_ID_PATTERN.test(n.network_id ?? "")) e.push("network_id");
  if (!/^[0-9a-f]{32}$/.test(n.notice_id ?? "")) e.push("notice_id");
  if (!isSha256Hex(n.message_id) || !isSha256Hex(n.block_hash)) e.push("references");
  if (n.scope !== "interface" && n.scope !== "distribution") e.push("scope");
  if (!/^[a-z][a-z0-9_]{1,63}$/.test(n.reason_code ?? "")) e.push("reason_code");
  if (n.legal_basis_reference !== null && (typeof n.legal_basis_reference !== "string" || n.legal_basis_reference.length > 200)) e.push("legal_basis_reference");
  if (!isRfc3339Utc(n.issued_at)) e.push("issued_at");
  if (!Number.isSafeInteger(n.epoch) || n.epoch < 1) e.push("epoch");
  return e;
}

export function verifySuppressionNotice(signed: SignedRecord<SuppressionNotice>, signerKeys: readonly string[], threshold: number): boolean {
  return validateSuppressionNotice(signed.record).length === 0 && countRecordSignatures(SEP.SUPPRESSION, signed, signerKeys) >= threshold;
}

/** Withdraws an earlier suppression notice; signed by the same signer set and threshold (Section 36.4). */
export interface SuppressionRetraction {
  protocol: "HMP";
  version: 1;
  type: "suppression_retraction";
  network_id: string;
  notice_id: string;
  reason_code: string;
  issued_at: string;
  epoch: number;
}

export function verifySuppressionRetraction(signed: SignedRecord<SuppressionRetraction>, signerKeys: readonly string[], threshold: number): boolean {
  const r = signed.record;
  const fields = ["protocol", "version", "type", "network_id", "notice_id", "reason_code", "issued_at", "epoch"];
  if (typeof r !== "object" || r === null || Object.keys(r).length !== fields.length || !fields.every((f) => f in r)) return false;
  if (r.protocol !== PROTOCOL || r.version !== PROTOCOL_VERSION || r.type !== "suppression_retraction") return false;
  if (!NETWORK_ID_PATTERN.test(r.network_id ?? "") || !/^[0-9a-f]{32}$/.test(r.notice_id ?? "") || !/^[a-z][a-z0-9_]{1,63}$/.test(r.reason_code ?? "")) return false;
  if (!isRfc3339Utc(r.issued_at) || !Number.isSafeInteger(r.epoch) || r.epoch < 1) return false;
  return countRecordSignatures(SEP.SUPPRESSION_RETRACTION, signed, signerKeys) >= threshold;
}

/**
 * Reports that a key was compromised from a given time. Signed by the Witness quorum of the current epoch.
 * It changes no history: verifiers use it to flag objects signed with that key after `compromised_since`.
 */
export interface KeyCompromiseNotice {
  protocol: "HMP";
  version: 1;
  type: "key_compromise_notice";
  network_id: string;
  key_id: string;
  role: "publisher" | "witness" | "moderation_operator" | "suppression_signer" | "curator" | "context_editor" | "partner_approver" | "partner" | "author" | "guardian";
  compromised_since: string;
  issued_at: string;
  epoch: number;
}

const COMPROMISE_ROLES = ["publisher", "witness", "moderation_operator", "suppression_signer", "curator", "context_editor", "partner_approver", "partner", "author", "guardian"];

export function verifyKeyCompromiseNotice(signed: SignedRecord<KeyCompromiseNotice>, witnessKeys: readonly string[], quorum: number): boolean {
  const r = signed.record;
  const fields = ["protocol", "version", "type", "network_id", "key_id", "role", "compromised_since", "issued_at", "epoch"];
  if (typeof r !== "object" || r === null || Object.keys(r).length !== fields.length || !fields.every((f) => f in r)) return false;
  if (r.protocol !== PROTOCOL || r.version !== PROTOCOL_VERSION || r.type !== "key_compromise_notice") return false;
  if (!NETWORK_ID_PATTERN.test(r.network_id ?? "") || !isSha256Hex(r.key_id) || !COMPROMISE_ROLES.includes(r.role)) return false;
  if (!isRfc3339Utc(r.compromised_since) || !isRfc3339Utc(r.issued_at) || r.compromised_since > r.issued_at || !Number.isSafeInteger(r.epoch) || r.epoch < 1) return false;
  return countRecordSignatures(SEP.KEY_COMPROMISE, signed, witnessKeys) >= quorum;
}

export interface CollectionManifest {
  protocol: "HMP";
  version: 1;
  type: "collection_manifest";
  network_id: string;
  collection_id: string;
  title: string;
  description: string;
  curator_key_id: string;
  message_ids: string[];
  created_at: string;
}

export function verifyCollectionManifest(signed: SignedRecord<CollectionManifest>, curatorKeys: readonly string[]): boolean {
  const r = signed.record;
  if (r.type !== "collection_manifest" || !Array.isArray(r.message_ids) || !r.message_ids.every(isSha256Hex)) return false;
  if (new Set(r.message_ids).size !== r.message_ids.length || !isRfc3339Utc(r.created_at)) return false;
  const curator = curatorKeys.find((k) => keyIdOf(k) === r.curator_key_id);
  return curator !== undefined && countRecordSignatures(SEP.COLLECTION, signed, [curator]) === 1;
}

export interface ContextReleaseManifest {
  protocol: "HMP";
  version: 1;
  type: "context_release";
  network_id: string;
  release: string;
  created_at: string;
  ai_assistance_disclosure: string;
  /** Relative path -> lowercase hex SHA-256 of file bytes. */
  files: Record<string, string>;
}

export function verifyContextRelease(signed: SignedRecord<ContextReleaseManifest>, editorKeys: readonly string[]): boolean {
  const r = signed.record;
  if (r.type !== "context_release" || typeof r.files !== "object" || r.files === null) return false;
  if (!Object.values(r.files).every(isSha256Hex)) return false;
  return countRecordSignatures(SEP.CONTEXT, signed, editorKeys) >= 1;
}

export interface PartnerAuthorization {
  protocol: "HMP";
  version: 1;
  type: "partner_authorization";
  network_id: string;
  partner_name: string;
  partner_key: string;
  valid_from: string;
  valid_until: string;
  daily_limit: number;
}

export function verifyPartnerAuthorization(signed: SignedRecord<PartnerAuthorization>, approverKeys: readonly string[], now: Date): boolean {
  const r = signed.record;
  if (r.type !== "partner_authorization" || !isRfc3339Utc(r.valid_from) || !isRfc3339Utc(r.valid_until)) return false;
  const t = now.getTime();
  if (t < Date.parse(r.valid_from) || t > Date.parse(r.valid_until)) return false;
  return countRecordSignatures(SEP.PARTNER, signed, approverKeys) >= 1;
}
