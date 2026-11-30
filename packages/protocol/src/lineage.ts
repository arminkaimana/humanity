/**
 * Lineage capsules (Specification Section 34).
 *
 * lineage_tag = HEX(PBKDF2-HMAC-SHA256(password = family_secret_bytes,
 *                                      salt = UTF8("HMP:LINEAGE:1") || 0x00 || UTF8(network_id),
 *                                      iterations = 600000, length = 32))
 *
 * The 128-bit family secret is encoded for humans as a 12-word BIP-39 English mnemonic
 * (the wordlist is MIT-licensed and archived with the protocol documentation) and as hex.
 */

import { entropyToMnemonic, mnemonicToEntropy, validateMnemonic } from "@scure/bip39";
import { wordlist as english } from "@scure/bip39/wordlists/english.js";
import { pbkdf2Async } from "@noble/hashes/pbkdf2.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { FAMILY_SECRET_BYTES, LINEAGE_ITERATIONS, LINEAGE_SCHEME, SEP, type DomainSeparator } from "./constants.js";
import { ProtocolError, fromHex, randomBytes, toHex, utf8 } from "./encoding.js";
import { domainInput } from "./hash.js";
import type { LineageField } from "./payload.js";

export function newFamilySecret(): Uint8Array {
  return randomBytes(FAMILY_SECRET_BYTES);
}

export function familySecretToWords(secret: Uint8Array): string {
  if (secret.length !== FAMILY_SECRET_BYTES) throw new ProtocolError("invalid_length", "Family secret must be 16 bytes");
  return entropyToMnemonic(secret, english);
}

/** Accepts the 12-word form (case and spacing insensitive) or the 32-character hex form (spaces and dashes ignored). */
export function parseFamilyKey(input: string): Uint8Array {
  const compact = input.trim().toLowerCase();
  const hex = compact.replace(/[\s-]/g, "");
  if (/^[0-9a-f]{32}$/.test(hex)) return fromHex(hex, FAMILY_SECRET_BYTES);
  const words = compact.split(/\s+/).join(" ");
  if (!validateMnemonic(words, english)) throw new ProtocolError("invalid_family_key", "Not a valid family key");
  return mnemonicToEntropy(words, english);
}

export function familySecretToHex(secret: Uint8Array): string {
  return toHex(secret).replace(/(.{4})(?!$)/g, "$1-");
}

/** Lineage salt; HMP 1 uses SEP.LINEAGE, HMP 2 uses SEP_V2.LINEAGE with the network name. */
export function lineageSalt(networkId: string, separator: DomainSeparator = SEP.LINEAGE): Uint8Array {
  return domainInput(separator, utf8(networkId));
}

export async function deriveLineageTag(
  secret: Uint8Array,
  networkId: string,
  iterations: number = LINEAGE_ITERATIONS,
  separator: DomainSeparator = SEP.LINEAGE,
): Promise<string> {
  if (secret.length !== FAMILY_SECRET_BYTES) throw new ProtocolError("invalid_length", "Family secret must be 16 bytes");
  const salt = lineageSalt(networkId, separator);
  const subtle = typeof crypto !== "undefined" ? crypto.subtle : undefined;
  if (subtle) {
    const key = await subtle.importKey("raw", secret as BufferSource, "PBKDF2", false, ["deriveBits"]);
    const bits = await subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
    return toHex(new Uint8Array(bits));
  }
  return toHex(await pbkdf2Async(sha256, secret, salt, { c: iterations, dkLen: 32 }));
}

export async function lineageField(secret: Uint8Array, networkId: string, publicLabel: string | null = null): Promise<LineageField> {
  return { scheme: LINEAGE_SCHEME, iterations: LINEAGE_ITERATIONS, tag: await deriveLineageTag(secret, networkId), public_label: publicLabel };
}
