/**
 * Sealed family messages (Specification Section 47).
 *
 * A sealed message keeps its text readable only by holders of the family key:
 *
 *   seal_key   = HKDF-SHA256(ikm  = family_secret (16 bytes),
 *                            salt = UTF8("HMP:FAMILY_SEAL:1") || 0x00 || UTF8(network_id),
 *                            info = payload nonce (16 bytes),
 *                            L    = 32)
 *   plaintext  = JCS({ content, context_note })
 *   ciphertext = AES-256-GCM(seal_key, iv = 12 random bytes, aad = empty, plaintext) || tag (16 bytes)
 *
 * The key is unique per message because every payload has a fresh random nonce. Revealing one message's seal_key
 * (for example to the moderation service before publication) reveals that message only, never the family secret
 * or other messages of the same family.
 *
 * Only published standards and maintained, audited implementations are used (RFC 5869 HKDF and NIST SP 800-38D
 * AES-GCM from the noble libraries). Encryption is not promised to stay secure for centuries (Section 47.6).
 */

import { gcm } from "@noble/ciphers/aes.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { FAMILY_SECRET_BYTES, SEAL_LIMITS, SEAL_SCHEME, SEP } from "./constants.js";
import { ProtocolError, fromBase64url, fromHex, randomBytes, toBase64url, utf8 } from "./encoding.js";
import { domainInput } from "./hash.js";
import { canonicalBytes } from "./jcs.js";
import { normalizeUserText, validateSealedPlaintext, type SealedContent, type SealedPlaintext } from "./payload.js";

export function sealSalt(networkId: string): Uint8Array {
  return domainInput(SEP.FAMILY_SEAL, utf8(networkId));
}

/** Derives the per-message seal key from the family secret, the network and the payload nonce. */
export function deriveSealKey(familySecret: Uint8Array, networkId: string, payloadNonceHex: string): Uint8Array {
  if (familySecret.length !== FAMILY_SECRET_BYTES) throw new ProtocolError("invalid_length", "Family secret must be 16 bytes");
  return hkdf(sha256, familySecret, sealSalt(networkId), fromHex(payloadNonceHex, 16), SEAL_LIMITS.keyBytes);
}

/** Canonical plaintext bytes for sealing. Text is normalized exactly as public messages are. */
export function sealedPlaintextBytes(content: string, contextNote: string | null): Uint8Array {
  const note = contextNote === null ? null : normalizeUserText(contextNote);
  const plaintext: SealedPlaintext = { content: normalizeUserText(content), context_note: note === "" ? null : note };
  const bytes = canonicalBytes(plaintext);
  const v = validateSealedPlaintext(bytes);
  if (!v.ok) throw new ProtocolError("invalid_sealed_plaintext", v.issues.map((i) => `${i.path}: ${i.message}`).join("; "));
  return bytes;
}

export function sealWithKey(sealKey: Uint8Array, plaintextBytes: Uint8Array, iv: Uint8Array = randomBytes(SEAL_LIMITS.ivBytes)): SealedContent {
  if (sealKey.length !== SEAL_LIMITS.keyBytes) throw new ProtocolError("invalid_length", "Seal key must be 32 bytes");
  if (iv.length !== SEAL_LIMITS.ivBytes) throw new ProtocolError("invalid_length", "IV must be 12 bytes");
  return { scheme: SEAL_SCHEME, iv: toBase64url(iv), ciphertext: toBase64url(gcm(sealKey, iv).encrypt(plaintextBytes)) };
}

/** Decrypts and validates a sealed message. Throws on a wrong key, tampering or invalid plaintext. */
export function openSealed(sealKey: Uint8Array, sealed: SealedContent): SealedPlaintext {
  if (sealed.scheme !== SEAL_SCHEME) throw new ProtocolError("unsupported_seal", "Unsupported seal scheme");
  let bytes: Uint8Array;
  try {
    bytes = gcm(sealKey, fromBase64url(sealed.iv, SEAL_LIMITS.ivBytes)).decrypt(fromBase64url(sealed.ciphertext));
  } catch {
    throw new ProtocolError("seal_open_failed", "Wrong key or damaged ciphertext");
  }
  const v = validateSealedPlaintext(bytes);
  if (!v.ok || !v.plaintext) throw new ProtocolError("invalid_sealed_plaintext", "Decrypted text does not meet the protocol rules");
  return v.plaintext;
}

/** Convenience: opens a sealed message with the family secret. */
export function openSealedWithFamilySecret(familySecret: Uint8Array, networkId: string, payloadNonceHex: string, sealed: SealedContent): SealedPlaintext {
  return openSealed(deriveSealKey(familySecret, networkId, payloadNonceHex), sealed);
}
