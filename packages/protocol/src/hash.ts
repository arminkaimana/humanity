import { sha256 as nobleSha256 } from "@noble/hashes/sha2.js";
import type { DomainSeparator } from "./constants.js";
import { concatBytes, toHex, utf8 } from "./encoding.js";
import { canonicalBytes } from "./jcs.js";

export function sha256(data: Uint8Array): Uint8Array {
  return nobleSha256(data);
}

/** Domain-separated input: UTF8(separator) || 0x00 || data. */
export function domainInput(separator: DomainSeparator, data: Uint8Array): Uint8Array {
  return concatBytes(utf8(separator), new Uint8Array([0]), data);
}

/** SHA256(UTF8(separator) || 0x00 || data). */
export function domainHash(separator: DomainSeparator, data: Uint8Array): Uint8Array {
  return sha256(domainInput(separator, data));
}

/** Lowercase hex of SHA256(UTF8(separator) || 0x00 || JCS(value)). */
export function objectHash(separator: DomainSeparator, value: unknown): string {
  return toHex(domainHash(separator, canonicalBytes(value)));
}
