/**
 * Segments, identifier sets, manifests and timestamps (HMP-2 Sections 4.4, 5, 6, 7).
 */

import { PROTOCOL, SEP_V2 } from "../constants.js";
import { fromHex, isSha256Hex, toHex } from "../encoding.js";
import { domainHash } from "../hash.js";
import { canonicalBytes } from "../jcs.js";
import { inclusionPath, merkleRoot, verifyInclusion, type InclusionProof } from "../merkle.js";
import { NETWORK_ID_PATTERN } from "../payload.js";
import { V2_LIMITS, V2_VERSION } from "./constants.js";
import type { Event, ManifestBody } from "./event.js";

/** segment(id, bits) = first `bits` bits of SHA256("HMP:SEGMENT:2" || 0x00 || id_bytes) as an unsigned integer. */
export function segmentOf(idHex: string, bits: number): number {
  if (!Number.isInteger(bits) || bits < 0 || bits > V2_LIMITS.maxSegmentBits) throw new RangeError("segment bits must be 0..16");
  if (bits === 0) return 0;
  const h = domainHash(SEP_V2.SEGMENT, fromHex(idHex, 32));
  const first24 = (h[0]! << 16) | (h[1]! << 8) | h[2]!;
  return first24 >>> (24 - bits);
}

/** True when the identifiers are lowercase hex digests in strictly ascending order (no duplicates). */
export function isSortedIdSet(ids: readonly unknown[]): ids is string[] {
  for (let i = 0; i < ids.length; i++) {
    if (!isSha256Hex(ids[i])) return false;
    if (i > 0 && !((ids[i - 1] as string) < (ids[i] as string))) return false;
  }
  return true;
}

/** Sorts and de-duplicates identifiers. */
export function toIdSet(ids: Iterable<string>): string[] {
  return [...new Set(ids)].sort();
}

/** Merkle root of a set: RFC 9162 over identifiers in ascending byte order. */
export function setRoot(sortedIds: readonly string[]): string {
  if (!isSortedIdSet(sortedIds)) throw new RangeError("identifiers must be sorted, distinct lowercase hex digests");
  return merkleRoot(sortedIds);
}

export function setInclusionProof(sortedIds: readonly string[], id: string): InclusionProof {
  const index = sortedIds.indexOf(id);
  if (index < 0) throw new RangeError("identifier not in set");
  return { leaf_index: index, tree_size: sortedIds.length, path: inclusionPath(sortedIds, index) };
}

/** Is the event within a manifest scope? */
export function inScope(event: Pick<Event, "kind">, id: string, scope: ManifestBody["scope"]): boolean {
  return scope.kinds.includes(event.kind) && segmentOf(id, scope.segment_bits) === scope.segment;
}

export type ManifestListIssue = "manifest_unsorted" | "manifest_count_mismatch" | "manifest_root_mismatch";

/** Checks a published identifier list against a manifest body (Section 4.4). Scope is checked by the caller where events are present. */
export function checkManifestList(body: ManifestBody, ids: readonly unknown[]): ManifestListIssue[] {
  if (!isSortedIdSet(ids)) return ["manifest_unsorted"];
  const out: ManifestListIssue[] = [];
  if (ids.length !== body.count) out.push("manifest_count_mismatch");
  if (merkleRoot(ids) !== body.merkle_root) out.push("manifest_root_mismatch");
  return out;
}

/** Parses an identifier list file: one lowercase hex identifier per line, LF-terminated. */
export function parseIdList(text: string): string[] | null {
  if (text === "") return [];
  if (!text.endsWith("\n")) return null;
  const lines = text.slice(0, -1).split("\n");
  return lines.every(isSha256Hex) ? lines : null;
}

export function formatIdList(sortedIds: readonly string[]): string {
  return sortedIds.map((id) => `${id}\n`).join("");
}

export interface TimestampCommitment {
  protocol: "HMP";
  version: 2;
  type: "timestamp_commitment";
  network: string;
  count: number;
  merkle_root: string;
}

export interface TimestampProof {
  protocol: "HMP";
  version: 2;
  type: "timestamp_proof";
  id: string;
  commitment: TimestampCommitment;
  inclusion_proof: InclusionProof;
  /** base64 of the OpenTimestamps .ots file. */
  ots: string;
}

export function buildTimestampCommitment(network: string, sortedIds: readonly string[]): TimestampCommitment {
  if (sortedIds.length === 0) throw new RangeError("a commitment covers at least one identifier");
  return { protocol: PROTOCOL, version: V2_VERSION, type: "timestamp_commitment", network, count: sortedIds.length, merkle_root: setRoot(sortedIds) };
}

/** timestamp_digest = SHA256("HMP:TIMESTAMP:2" || 0x00 || JCS(commitment)), the 32 bytes submitted to OpenTimestamps. */
export function timestampDigest(commitment: TimestampCommitment): string {
  return toHex(domainHash(SEP_V2.TIMESTAMP, canonicalBytes(commitment)));
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactly(o: Record<string, unknown>, keys: readonly string[]): boolean {
  const k = Object.keys(o);
  return k.length === keys.length && keys.every((x) => k.includes(x));
}

export function isTimestampCommitment(value: unknown): value is TimestampCommitment {
  return (
    isObject(value) &&
    hasExactly(value, ["protocol", "version", "type", "network", "count", "merkle_root"]) &&
    value.protocol === PROTOCOL &&
    value.version === V2_VERSION &&
    value.type === "timestamp_commitment" &&
    typeof value.network === "string" &&
    NETWORK_ID_PATTERN.test(value.network) &&
    typeof value.count === "number" &&
    Number.isSafeInteger(value.count) &&
    value.count >= 1 &&
    isSha256Hex(value.merkle_root)
  );
}

/**
 * Checks the HMP part of a timestamp proof: shape, and inclusion of `id` under the commitment root with tree_size = count.
 * The OpenTimestamps part (Bitcoin attestation of the digest) must be checked with OpenTimestamps software.
 * Returns the digest to check with OpenTimestamps, or null if the HMP part is invalid.
 */
export function verifyTimestampProofStructure(value: unknown): string | null {
  if (!isObject(value) || !hasExactly(value, ["protocol", "version", "type", "id", "commitment", "inclusion_proof", "ots"])) return null;
  if (value.protocol !== PROTOCOL || value.version !== V2_VERSION || value.type !== "timestamp_proof") return null;
  if (!isSha256Hex(value.id) || !isTimestampCommitment(value.commitment)) return null;
  if (typeof value.ots !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(value.ots) || value.ots.length % 4 !== 0 || value.ots.length === 0) return null;
  const p = value.inclusion_proof;
  if (!isObject(p) || !hasExactly(p, ["leaf_index", "tree_size", "path"])) return null;
  if (p.tree_size !== value.commitment.count) return null;
  if (!verifyInclusion(value.id, p as unknown as InclusionProof, value.commitment.merkle_root)) return null;
  return timestampDigest(value.commitment);
}
