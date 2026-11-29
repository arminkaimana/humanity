/** Author attestations (Section 35.3) and moderation attestations (Section 37.3). */

import { REVIEW_TYPES, SEP, type ReviewType } from "./constants.js";
import { fromHex, isSha256Hex } from "./encoding.js";
import { canonicalBytes } from "./jcs.js";
import { isPublicKey, keyIdOf, signDomain, verifyDomain } from "./keys.js";

/** author_signature = Ed25519.Sign(sk, UTF8("HMP:AUTHOR:1") || 0x00 || message_id_bytes). */
export function signAuthorAttestation(secretKey: string, messageId: string): string {
  return signDomain(secretKey, SEP.AUTHOR, fromHex(messageId, 32));
}

export function verifyAuthorAttestation(publicKey: string, messageId: string, signature: string): boolean {
  if (!isSha256Hex(messageId) || !isPublicKey(publicKey)) return false;
  return verifyDomain(publicKey, signature, SEP.AUTHOR, fromHex(messageId, 32));
}

export interface ModerationAttestation {
  operator_key_id: string;
  policy_version: string;
  policy_digest: string;
  review_type: ReviewType;
  decided_on: string;
  signature: string;
}

export type UnsignedModerationAttestation = Omit<ModerationAttestation, "signature">;

/**
 * Moderation signature input:
 * UTF8("HMP:MODERATION:1") || 0x00 || JCS({ message_id, operator_key_id, policy_version, policy_digest, review_type, decided_on })
 */
export function moderationSigningBytes(messageId: string, a: UnsignedModerationAttestation): Uint8Array {
  return canonicalBytes({
    message_id: messageId,
    operator_key_id: a.operator_key_id,
    policy_version: a.policy_version,
    policy_digest: a.policy_digest,
    review_type: a.review_type,
    decided_on: a.decided_on,
  });
}

export function signModerationAttestation(
  secretKey: string,
  messageId: string,
  a: UnsignedModerationAttestation,
): ModerationAttestation {
  return { ...a, signature: signDomain(secretKey, SEP.MODERATION, moderationSigningBytes(messageId, a)) };
}

export function isModerationAttestationShape(value: unknown): value is ModerationAttestation {
  if (typeof value !== "object" || value === null) return false;
  const a = value as Record<string, unknown>;
  const keys = ["operator_key_id", "policy_version", "policy_digest", "review_type", "decided_on", "signature"];
  if (Object.keys(a).length !== keys.length || !keys.every((k) => k in a)) return false;
  return (
    isSha256Hex(a.operator_key_id) &&
    typeof a.policy_version === "string" &&
    isSha256Hex(a.policy_digest) &&
    REVIEW_TYPES.includes(a.review_type as ReviewType) &&
    typeof a.decided_on === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(a.decided_on) &&
    typeof a.signature === "string"
  );
}

/** Verifies the attestation signature against the operator's public key (authorization is checked by the caller). */
export function verifyModerationAttestation(publicKey: string, messageId: string, a: ModerationAttestation): boolean {
  if (!isModerationAttestationShape(a) || keyIdOf(publicKey) !== a.operator_key_id) return false;
  return verifyDomain(publicKey, a.signature, SEP.MODERATION, moderationSigningBytes(messageId, a));
}
