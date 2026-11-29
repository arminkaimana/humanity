/** Ed25519 keys and domain-separated signatures (RFC 8032). */

import { ed25519 } from "@noble/curves/ed25519.js";
import { SEP, type DomainSeparator } from "./constants.js";
import { ProtocolError, fromBase64url, toBase64url, toHex } from "./encoding.js";
import { domainHash, domainInput } from "./hash.js";

export interface KeyPair {
  /** 32-byte Ed25519 secret seed, base64url. */
  secretKey: string;
  /** 32-byte Ed25519 public key, base64url. */
  publicKey: string;
  /** Key identifier: hex SHA256("HMP:KEY_ID:1" || 0x00 || public key bytes). */
  keyId: string;
}

export function generateKeyPair(): KeyPair {
  const secret = ed25519.utils.randomSecretKey();
  return keyPairFromSecret(toBase64url(secret));
}

export function keyPairFromSecret(secretKey: string): KeyPair {
  const secret = fromBase64url(secretKey, 32);
  const pub = ed25519.getPublicKey(secret);
  const publicKey = toBase64url(pub);
  return { secretKey, publicKey, keyId: keyIdOf(publicKey) };
}

export function keyIdOf(publicKey: string): string {
  return toHex(domainHash(SEP.KEY_ID, fromBase64url(publicKey, 32)));
}

export function isPublicKey(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(value)) return false;
  try {
    const bytes = fromBase64url(value, 32);
    // Reject non-canonical encodings and small-order points (identity and torsion points).
    return ed25519.utils.isValidPublicKey(bytes) && !ed25519.Point.fromBytes(bytes).isSmallOrder();
  } catch {
    return false;
  }
}

/** Signs UTF8(separator) || 0x00 || data. Returns a base64url signature. */
export function signDomain(secretKey: string, separator: DomainSeparator, data: Uint8Array): string {
  const sig = ed25519.sign(domainInput(separator, data), fromBase64url(secretKey, 32));
  return toBase64url(sig);
}

/** Verifies a domain-separated signature. Never throws for malformed input; returns false instead. */
export function verifyDomain(publicKey: string, signature: string, separator: DomainSeparator, data: Uint8Array): boolean {
  try {
    const sig = fromBase64url(signature, 64);
    const pub = fromBase64url(publicKey, 32);
    return ed25519.verify(sig, domainInput(separator, data), pub, { zip215: false });
  } catch (error) {
    if (error instanceof ProtocolError) return false;
    return false;
  }
}
