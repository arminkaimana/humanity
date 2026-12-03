/** Deterministic helpers for tests and fixtures. NEVER use these keys for a real network. */

import { sha512 } from "@noble/hashes/sha2.js";
import { toBase64url, utf8 } from "./encoding.js";
import { sha256 } from "./hash.js";
import { keyPairFromSecret, type KeyPair } from "./keys.js";

/** Deterministic composite key derived from a label: SHA512("HMP-TEST-KEY:" + label). Test use only. */
export function testKey(label: string): KeyPair {
  return keyPairFromSecret(toBase64url(sha512(utf8(`HMP-TEST-KEY:${label}`))));
}

/** Deterministic Ed25519 key derived from a label: SHA256("HMP-TEST-KEY:" + label). Test use only. */
export function testEd25519Key(label: string): KeyPair {
  return keyPairFromSecret(toBase64url(sha256(utf8(`HMP-TEST-KEY:${label}`))));
}
