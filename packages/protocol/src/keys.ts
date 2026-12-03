/**
 * Keys and domain-separated signatures (HMP-2 Section 1.3).
 *
 * Two key types exist:
 * - **composite** ML-DSA-65 + Ed25519 keys (RFC 10073, id-MLDSA65-Ed25519-SHA512), used by every event except
 *   `mls_message`; a signature is valid only if both components verify;
 * - **Ed25519** keys (RFC 8032, strict verification), used for the fresh one-time author key of `mls_message` and by
 *   the HMP 1 vectors that are kept unchanged.
 *
 * The type is told by length: secret keys are 32 bytes (Ed25519 seed) or 64 bytes (ML-DSA seed || Ed25519 seed), and
 * public keys 32 or 1984 bytes. Nothing here invents cryptography: it is RFC 10073 Sections 2–4 over FIPS 204 and RFC
 * 8032, with the implementations of @noble/post-quantum and @noble/curves.
 */

import { ed25519 } from "@noble/curves/ed25519.js";
import { sha512 } from "@noble/hashes/sha2.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { SEP, type DomainSeparator } from "./constants.js";
import { concatBytes, fromBase64url, randomBytes, toBase64url, toHex, utf8 } from "./encoding.js";
import { domainHash, domainInput } from "./hash.js";

export interface KeyPair {
  /** Secret key, base64url: 64 bytes for a composite key, 32 bytes for an Ed25519 key. */
  secretKey: string;
  /** Public key, base64url: 1984 bytes for a composite key, 32 bytes for an Ed25519 key. */
  publicKey: string;
  /** Key identifier: hex SHA256("HMP:KEY_ID:1" || 0x00 || public key bytes). */
  keyId: string;
}

/** Sizes of RFC 10073 id-MLDSA65-Ed25519-SHA512 and its components. */
export const COMPOSITE = {
  mldsaPublicKeyBytes: 1952,
  mldsaSignatureBytes: 3309,
  publicKeyBytes: 1984,
  secretKeyBytes: 64,
  signatureBytes: 3373,
  /** base64url lengths without padding. */
  publicKeyChars: 2646,
  secretKeyChars: 86,
  signatureChars: 4498,
} as const;

export const ED25519 = { publicKeyChars: 43, secretKeyChars: 43, signatureChars: 86 } as const;

/** RFC 10073 Section 2.2 prefix, ASCII "CompositeAlgorithmSignatures2025". */
const COMPOSITE_PREFIX = utf8("CompositeAlgorithmSignatures2025");
/** RFC 10073 Section 6 label of id-MLDSA65-Ed25519-SHA512. */
const COMPOSITE_LABEL = utf8("COMPSIG-MLDSA65-Ed25519-SHA512");

/** M' = Prefix || Label || len(ctx) || ctx || SHA512(M), with an empty ctx (RFC 10073 Section 2.1). */
function messageRepresentative(message: Uint8Array): Uint8Array {
  return concatBytes(COMPOSITE_PREFIX, COMPOSITE_LABEL, new Uint8Array([0]), sha512(message));
}

const B64 = /^[A-Za-z0-9_-]*$/;

export function isCompositeSecretKey(secretKey: string): boolean {
  return secretKey.length === COMPOSITE.secretKeyChars && B64.test(secretKey);
}

// ---------------------------------------------------------------------------------------------------------------------
// Key generation

/** A new composite ML-DSA-65 + Ed25519 key: the key type of every event author except `mls_message`. */
export function generateKeyPair(): KeyPair {
  return keyPairFromSecret(toBase64url(randomBytes(COMPOSITE.secretKeyBytes)));
}

/** A new Ed25519 key, for the one-time author key of an `mls_message`. */
export function generateEd25519KeyPair(): KeyPair {
  return keyPairFromSecret(toBase64url(ed25519.utils.randomSecretKey()));
}

/** Derives the key pair of a composite (64-byte) or Ed25519 (32-byte) secret key. */
export function keyPairFromSecret(secretKey: string): KeyPair {
  if (isCompositeSecretKey(secretKey)) {
    const secret = fromBase64url(secretKey, COMPOSITE.secretKeyBytes);
    const mldsa = ml_dsa65.keygen(secret.subarray(0, 32));
    const pub = concatBytes(mldsa.publicKey, ed25519.getPublicKey(secret.subarray(32)));
    const publicKey = toBase64url(pub);
    return { secretKey, publicKey, keyId: keyIdOf(publicKey) };
  }
  const secret = fromBase64url(secretKey, 32);
  const publicKey = toBase64url(ed25519.getPublicKey(secret));
  return { secretKey, publicKey, keyId: keyIdOf(publicKey) };
}

/** key_id = HEX(domain_hash("HMP:KEY_ID:1", public key bytes)), for either key type. */
export function keyIdOf(publicKey: string): string {
  const bytes = publicKey.length === COMPOSITE.publicKeyChars ? fromBase64url(publicKey, COMPOSITE.publicKeyBytes) : fromBase64url(publicKey, 32);
  return toHex(domainHash(SEP.KEY_ID, bytes));
}

// ---------------------------------------------------------------------------------------------------------------------
// Public key checks

function isEd25519PublicKeyBytes(bytes: Uint8Array): boolean {
  try {
    // Reject non-canonical encodings and small-order points (identity and torsion points).
    return ed25519.utils.isValidPublicKey(bytes) && !ed25519.Point.fromBytes(bytes).isSmallOrder();
  } catch {
    return false;
  }
}

/** A valid Ed25519 public key (Section 1.3): canonical, not of small order. */
export function isEd25519PublicKey(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== ED25519.publicKeyChars || !B64.test(value)) return false;
  try {
    return isEd25519PublicKeyBytes(fromBase64url(value, 32));
  } catch {
    return false;
  }
}

/** A valid composite public key: 1984 bytes whose Ed25519 component is a valid Ed25519 public key. */
export function isCompositePublicKey(value: unknown): value is string {
  if (typeof value !== "string" || value.length !== COMPOSITE.publicKeyChars || !B64.test(value)) return false;
  try {
    const bytes = fromBase64url(value, COMPOSITE.publicKeyBytes);
    return isEd25519PublicKeyBytes(bytes.subarray(COMPOSITE.mldsaPublicKeyBytes));
  } catch {
    return false;
  }
}

/** The key type of event authors other than `mls_message`, of `new_key` and of `assisted_by`: composite. */
export const isPublicKey = isCompositePublicKey;

// ---------------------------------------------------------------------------------------------------------------------
// Signatures

export interface SignOptions {
  /** Deterministic ML-DSA signing (FIPS 204 with rnd = 0^32), for reproducible test vectors. Hedged by default. */
  deterministic?: boolean;
}

/** Signs domain_input(separator, data) with a composite or Ed25519 secret key. Returns a base64url signature. */
export function signDomain(secretKey: string, separator: DomainSeparator | string, data: Uint8Array, options: SignOptions = {}): string {
  const message = domainInput(separator as DomainSeparator, data);
  if (isCompositeSecretKey(secretKey)) {
    const secret = fromBase64url(secretKey, COMPOSITE.secretKeyBytes);
    const m = messageRepresentative(message);
    const mldsa = ml_dsa65.keygen(secret.subarray(0, 32));
    const mldsaSig = ml_dsa65.sign(m, mldsa.secretKey, { context: COMPOSITE_LABEL, ...(options.deterministic ? { extraEntropy: false as const } : {}) });
    const edSig = ed25519.sign(m, secret.subarray(32));
    return toBase64url(concatBytes(mldsaSig, edSig));
  }
  return toBase64url(ed25519.sign(message, fromBase64url(secretKey, 32)));
}

/**
 * Verifies a domain-separated signature under a composite or Ed25519 public key. Ed25519 verification is strict
 * (Section 1.3); a composite signature is valid only if both components verify (RFC 10073 Section 3.3). Never throws.
 */
export function verifyDomain(publicKey: string, signature: string, separator: DomainSeparator | string, data: Uint8Array): boolean {
  try {
    const message = domainInput(separator as DomainSeparator, data);
    if (isCompositePublicKey(publicKey)) {
      if (signature.length !== COMPOSITE.signatureChars) return false;
      const pub = fromBase64url(publicKey, COMPOSITE.publicKeyBytes);
      const sig = fromBase64url(signature, COMPOSITE.signatureBytes);
      const m = messageRepresentative(message);
      const mldsaOk = ml_dsa65.verify(sig.subarray(0, COMPOSITE.mldsaSignatureBytes), m, pub.subarray(0, COMPOSITE.mldsaPublicKeyBytes), { context: COMPOSITE_LABEL });
      const edOk = ed25519.verify(sig.subarray(COMPOSITE.mldsaSignatureBytes), m, pub.subarray(COMPOSITE.mldsaPublicKeyBytes), { zip215: false });
      return mldsaOk && edOk;
    }
    if (!isEd25519PublicKey(publicKey) || signature.length !== ED25519.signatureChars) return false;
    return ed25519.verify(fromBase64url(signature, 64), message, fromBase64url(publicKey, 32), { zip215: false });
  } catch {
    return false;
  }
}
