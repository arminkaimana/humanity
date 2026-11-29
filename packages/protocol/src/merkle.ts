/**
 * Merkle trees following RFC 9162 Section 2.1.
 *
 * leaf_hash     = SHA256(0x00 || message_id_bytes)
 * internal_hash = SHA256(0x01 || left || right)
 * MTH of n > 1 leaves splits at k, the largest power of two smaller than n.
 * The empty tree hash is SHA256 of the empty string.
 */

import { BLOCK_LIMITS } from "./constants.js";
import { ProtocolError, concatBytes, equalBytes, fromHex, isSha256Hex, toHex } from "./encoding.js";
import { sha256 } from "./hash.js";

export function leafHash(idHex: string): Uint8Array {
  return sha256(concatBytes(new Uint8Array([0]), fromHex(idHex, 32)));
}

function nodeHash(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concatBytes(new Uint8Array([1]), left, right));
}

function largestPowerOfTwoBelow(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

function mth(leaves: Uint8Array[], start: number, end: number): Uint8Array {
  const n = end - start;
  if (n === 0) return sha256(new Uint8Array(0));
  if (n === 1) return leaves[start]!;
  const k = largestPowerOfTwoBelow(n);
  return nodeHash(mth(leaves, start, start + k), mth(leaves, start + k, end));
}

/** Merkle root over identifiers (hex SHA-256 values). */
export function merkleRoot(ids: readonly string[]): string {
  const leaves = ids.map(leafHash);
  return toHex(mth(leaves, 0, leaves.length));
}

/** RFC 9162 PATH(m, D[n]): sibling hashes from leaf to root. */
export function inclusionPath(ids: readonly string[], index: number): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= ids.length) {
    throw new ProtocolError("invalid_index", "Leaf index out of range");
  }
  const leaves = ids.map(leafHash);
  const path: Uint8Array[] = [];
  const walk = (m: number, start: number, end: number): void => {
    const n = end - start;
    if (n <= 1) return;
    const k = largestPowerOfTwoBelow(n);
    if (m < k) {
      walk(m, start, start + k);
      path.push(mth(leaves, start + k, end));
    } else {
      walk(m - k, start + k, end);
      path.push(mth(leaves, start, start + k));
    }
  };
  walk(index, 0, leaves.length);
  return path.map(toHex);
}

export interface InclusionProof {
  leaf_index: number;
  tree_size: number;
  path: string[];
}

/** RFC 9162 Section 2.1.3.2 inclusion verification. Returns false for any malformed input. */
export function verifyInclusion(idHex: string, proof: InclusionProof, rootHex: string): boolean {
  const { leaf_index: index, tree_size: size, path } = proof;
  if (!isSha256Hex(idHex) || !isSha256Hex(rootHex)) return false;
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(size) || index < 0 || index >= size) return false;
  if (!Array.isArray(path) || path.length > BLOCK_LIMITS.maxProofLength || !path.every(isSha256Hex)) return false;
  let fn = index;
  let sn = size - 1;
  let r = leafHash(idHex);
  for (const p of path) {
    const sibling = fromHex(p, 32);
    if (sn === 0) return false;
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(sibling, r);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn = Math.floor(fn / 2);
          sn = Math.floor(sn / 2);
        }
      }
    } else {
      r = nodeHash(r, sibling);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 && equalBytes(r, fromHex(rootHex, 32));
}
