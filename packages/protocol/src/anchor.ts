/**
 * Daily anchor commitments for OpenTimestamps (Specification Section 10).
 *
 * The commitment aggregates certified block hashes in a Merkle tree (same construction as Section 8.8).
 * anchor_digest = SHA256("HMP:ANCHOR:1" || 0x00 || JCS(commitment)) is the 32-byte value submitted to OpenTimestamps.
 */

import { PROTOCOL, PROTOCOL_VERSION, SEP } from "./constants.js";
import { isSha256Hex } from "./encoding.js";
import { objectHash } from "./hash.js";
import { inclusionPath, merkleRoot, verifyInclusion, type InclusionProof } from "./merkle.js";

export interface AnchorCommitment {
  protocol: "HMP";
  version: 1;
  type: "anchor_commitment";
  network_id: string;
  date: string;
  block_hashes: string[];
  merkle_root: string;
}

export function buildAnchorCommitment(networkId: string, date: string, blockHashes: string[]): AnchorCommitment {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Anchor date must be YYYY-MM-DD");
  if (blockHashes.length === 0 || !blockHashes.every(isSha256Hex)) throw new Error("Anchor needs at least one valid block hash");
  return { protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "anchor_commitment", network_id: networkId, date, block_hashes: blockHashes, merkle_root: merkleRoot(blockHashes) };
}

export function anchorDigest(c: AnchorCommitment): string {
  return objectHash(SEP.ANCHOR, c);
}

export function anchorInclusionProof(c: AnchorCommitment, blockHash: string): InclusionProof {
  const index = c.block_hashes.indexOf(blockHash);
  return { leaf_index: index, tree_size: c.block_hashes.length, path: inclusionPath(c.block_hashes, index) };
}

export function verifyAnchorCommitment(c: AnchorCommitment): boolean {
  return c.type === "anchor_commitment" && c.block_hashes.length > 0 && c.block_hashes.every(isSha256Hex) && merkleRoot(c.block_hashes) === c.merkle_root;
}

export function verifyBlockInAnchor(c: AnchorCommitment, blockHash: string, proof: InclusionProof): boolean {
  return verifyAnchorCommitment(c) && verifyInclusion(blockHash, proof, c.merkle_root);
}
