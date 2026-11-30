/** Deterministic helpers for tests and fixtures. NEVER use these keys for a real network. */

import { toBase64url, utf8 } from "./encoding.js";
import { sha256 } from "./hash.js";
import { keyPairFromSecret, type KeyPair } from "./keys.js";

/** Deterministic key derived from a label: SHA256("HMP-TEST-KEY:" + label). Test use only. */
export function testKey(label: string): KeyPair {
  return keyPairFromSecret(toBase64url(sha256(utf8(`HMP-TEST-KEY:${label}`))));
}
