/** Archival blocks, entries, redaction tombstones and block certificates (Sections 8.6–8.8, 9, 36.5). */

import { isModerationAttestationShape, verifyAuthorAttestation, verifyModerationAttestation, type ModerationAttestation } from "./attestations.js";
import { BLOCK_LIMITS, PROTOCOL, PROTOCOL_VERSION, SEP } from "./constants.js";
import { fromHex, isSha256Hex } from "./encoding.js";
import { objectHash } from "./hash.js";
import { canonicalBytes } from "./jcs.js";
import { countValidSignatures, type EpochConfig, type KeySignature } from "./governance.js";
import { keyIdOf, signDomain, verifyDomain } from "./keys.js";
import { merkleRoot } from "./merkle.js";
import { computeMessageId, isRfc3339Utc, validateMessagePayload, type MessagePayload } from "./payload.js";

export interface BlockHeader {
  protocol: "HMP";
  version: 1;
  network_id: string;
  type: "message_block";
  height: number;
  epoch: number;
  previous_block_hash: string;
  created_at: string;
  message_count: number;
  first_message_sequence: number;
  last_message_sequence: number;
  merkle_root: string;
  body_hash: string;
  publisher_key_id: string;
  hash_algorithm: "sha256";
  signature_algorithm: "ed25519";
}

export interface BlockEntry {
  message_id: string;
  payload: MessagePayload;
  author_signature: string | null;
  moderation: ModerationAttestation;
}

export interface RedactionTombstone {
  type: "redaction_tombstone";
  message_id: string;
  entry_digest: string;
  notice_id: string | null;
}

export type StoredEntry = BlockEntry | RedactionTombstone;

export interface BlockBody {
  protocol: "HMP";
  version: 1;
  type: "message_block_body";
  entries: StoredEntry[];
}

export interface BlockCertificate {
  protocol: "HMP";
  version: 1;
  type: "block_certificate";
  network_id: string;
  epoch: number;
  height: number;
  block_hash: string;
  publisher_signature: KeySignature;
  witness_signatures: KeySignature[];
}

export function isTombstone(entry: StoredEntry): entry is RedactionTombstone {
  return (entry as RedactionTombstone).type === "redaction_tombstone";
}

/** entry_digest = HEX(SHA256("HMP:ENTRY:1" || 0x00 || JCS(entry))). */
export function computeEntryDigest(entry: BlockEntry): string {
  return objectHash(SEP.ENTRY, entry);
}

/** body_hash = HEX(SHA256("HMP:BODY:1" || 0x00 || JCS([entry_digest...]))). */
export function computeBodyHash(entryDigests: readonly string[]): string {
  return objectHash(SEP.BODY, entryDigests);
}

/** block_hash = HEX(SHA256("HMP:BLOCK:1" || 0x00 || JCS(header))). */
export function computeBlockHash(header: BlockHeader): string {
  return objectHash(SEP.BLOCK, header);
}

export function entryDigestOf(entry: StoredEntry): string {
  return isTombstone(entry) ? entry.entry_digest : computeEntryDigest(entry);
}

export function makeTombstone(entry: BlockEntry, noticeId: string | null): RedactionTombstone {
  return { type: "redaction_tombstone", message_id: entry.message_id, entry_digest: computeEntryDigest(entry), notice_id: noticeId };
}

export interface BuildBlockInput {
  networkId: string;
  epoch: number;
  height: number;
  previousBlockHash: string;
  createdAt: string;
  firstMessageSequence: number;
  publisherPublicKey: string;
  entries: BlockEntry[];
}

export function buildBlockHeader(input: BuildBlockInput): BlockHeader {
  if (input.entries.length === 0) throw new Error("A message block needs at least one entry");
  const ids = input.entries.map((e) => e.message_id);
  return {
    protocol: PROTOCOL,
    version: PROTOCOL_VERSION,
    network_id: input.networkId,
    type: "message_block",
    height: input.height,
    epoch: input.epoch,
    previous_block_hash: input.previousBlockHash,
    created_at: input.createdAt,
    message_count: input.entries.length,
    first_message_sequence: input.firstMessageSequence,
    last_message_sequence: input.firstMessageSequence + input.entries.length - 1,
    merkle_root: merkleRoot(ids),
    body_hash: computeBodyHash(input.entries.map(computeEntryDigest)),
    publisher_key_id: keyIdOf(input.publisherPublicKey),
    hash_algorithm: "sha256",
    signature_algorithm: "ed25519",
  };
}

export function signBlockAsPublisher(secretKey: string, publicKey: string, blockHash: string): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, SEP.PUBLISHER_SIG, fromHex(blockHash, 32)) };
}

export function signBlockAsWitness(secretKey: string, publicKey: string, blockHash: string): KeySignature {
  return { key_id: keyIdOf(publicKey), signature: signDomain(secretKey, SEP.WITNESS_SIG, fromHex(blockHash, 32)) };
}

export function verifyPublisherSignature(publicKey: string, blockHash: string, sig: KeySignature): boolean {
  return sig?.key_id === keyIdOf(publicKey) && verifyDomain(publicKey, sig.signature, SEP.PUBLISHER_SIG, fromHex(blockHash, 32));
}

export interface BlockIssue {
  code: string;
  message: string;
  message_id?: string;
}

export function validateHeaderShape(h: BlockHeader, networkId: string): BlockIssue[] {
  const issues: BlockIssue[] = [];
  const add = (code: string, message: string) => issues.push({ code, message });
  const keys = [
    "protocol", "version", "network_id", "type", "height", "epoch", "previous_block_hash", "created_at", "message_count",
    "first_message_sequence", "last_message_sequence", "merkle_root", "body_hash", "publisher_key_id", "hash_algorithm", "signature_algorithm",
  ];
  if (typeof h !== "object" || h === null) return [{ code: "header_type", message: "Header must be an object" }];
  for (const k of Object.keys(h)) if (!keys.includes(k)) add("header_unknown_field", `Unknown header field ${k}`);
  if (h.protocol !== PROTOCOL || h.version !== PROTOCOL_VERSION || h.type !== "message_block") add("header_kind", "Not an HMP v1 message block");
  if (h.network_id !== networkId) add("network_mismatch", "Block belongs to another network");
  for (const k of ["height", "epoch", "message_count", "first_message_sequence", "last_message_sequence"] as const) {
    if (!Number.isSafeInteger(h[k]) || h[k] < 0) add("header_integer", `Invalid ${k}`);
  }
  if (h.height < 1 || h.epoch < 1 || h.message_count < 1 || h.first_message_sequence < 1) add("header_range", "Height, epoch, count and sequence start at 1");
  if (h.message_count > BLOCK_LIMITS.maxMessagesPerBlock) add("block_too_large", "Too many messages in block");
  if (h.last_message_sequence !== h.first_message_sequence + h.message_count - 1) add("sequence_range", "Sequence range does not match message count");
  for (const k of ["previous_block_hash", "merkle_root", "body_hash", "publisher_key_id"] as const) {
    if (!isSha256Hex(h[k])) add("header_hash", `Invalid ${k}`);
  }
  if (!isRfc3339Utc(h.created_at)) add("header_timestamp", "Invalid created_at");
  if (h.hash_algorithm !== "sha256" || h.signature_algorithm !== "ed25519") add("header_algorithm", "Unsupported algorithm");
  return issues;
}

export interface BodyVerificationOptions {
  /** Moderation operator keys authorized in the block's epoch. */
  moderationOperatorKeys: readonly string[];
  /** Moderation policy versions adopted in the block's epoch. */
  moderationPolicies: readonly { version: string; digest: string }[];
}

export interface BodyVerificationResult {
  issues: BlockIssue[];
  messageIds: string[];
  tombstones: number;
  contentBytes: number;
}

/** Verifies that a body matches its header, recomputing every identifier, digest, root and attestation. */
export function verifyBlockBody(header: BlockHeader, body: BlockBody, opts: BodyVerificationOptions): BodyVerificationResult {
  const issues: BlockIssue[] = [];
  const messageIds: string[] = [];
  let tombstones = 0;
  let contentBytes = 0;
  if (body?.protocol !== PROTOCOL || body.version !== PROTOCOL_VERSION || body.type !== "message_block_body" || !Array.isArray(body.entries)) {
    return { issues: [{ code: "body_kind", message: "Not an HMP v1 block body" }], messageIds, tombstones, contentBytes };
  }
  if (body.entries.length !== header.message_count) issues.push({ code: "count_mismatch", message: "Entry count differs from header" });
  const operatorById = new Map(opts.moderationOperatorKeys.map((k) => [keyIdOf(k), k]));
  const digests: string[] = [];
  const seen = new Set<string>();
  for (const entry of body.entries) {
    if (isTombstone(entry)) {
      tombstones++;
      if (!isSha256Hex(entry.message_id) || !isSha256Hex(entry.entry_digest)) {
        issues.push({ code: "tombstone_shape", message: "Malformed tombstone" });
        continue;
      }
      digests.push(entry.entry_digest);
      messageIds.push(entry.message_id);
    } else {
      const id = entry.message_id;
      const v = validateMessagePayload(entry.payload);
      if (!v.ok) {
        issues.push({ code: "payload_invalid", message: v.issues.map((i) => `${i.path}: ${i.message}`).join("; "), message_id: id });
      } else {
        if (entry.payload.network_id !== header.network_id) issues.push({ code: "payload_network", message: "Payload network mismatch", message_id: id });
        if (entry.payload.created_at > header.created_at) issues.push({ code: "message_after_block", message: "Message created_at is later than the block created_at", message_id: id });
        const recomputed = computeMessageId(entry.payload);
        if (recomputed !== id) issues.push({ code: "message_id_mismatch", message: "Message identifier does not match payload", message_id: id });
        contentBytes += canonicalBytes(entry.payload).length;
        const ak = entry.payload.author_key;
        if (ak) {
          if (entry.author_signature === null || !verifyAuthorAttestation(ak.public_key, id, entry.author_signature)) {
            issues.push({ code: "author_signature", message: "Invalid or missing author signature", message_id: id });
          }
        } else if (entry.author_signature !== null) {
          issues.push({ code: "author_signature", message: "Author signature without author key", message_id: id });
        }
        const m = entry.moderation;
        const opKey = isModerationAttestationShape(m) ? operatorById.get(m.operator_key_id) : undefined;
        const policy = opts.moderationPolicies.find((p) => p.version === m?.policy_version && p.digest === m?.policy_digest);
        if (!opKey || !policy || !verifyModerationAttestation(opKey, id, m) || m.policy_version !== entry.payload.moderation_policy_version) {
          issues.push({ code: "moderation_attestation", message: "Moderation attestation invalid or not authorized in this epoch", message_id: id });
        }
      }
      const keys = Object.keys(entry).sort().join(",");
      if (keys !== "author_signature,message_id,moderation,payload") issues.push({ code: "entry_shape", message: "Unexpected entry fields", message_id: id });
      digests.push(computeEntryDigest(entry));
      messageIds.push(id);
    }
    const last = messageIds[messageIds.length - 1]!;
    if (seen.has(last)) issues.push({ code: "duplicate_message", message: "Duplicate message in block", message_id: last });
    seen.add(last);
  }
  if (contentBytes > BLOCK_LIMITS.maxBlockMessageBytes) issues.push({ code: "block_too_large", message: "Block exceeds byte limit" });
  if (computeBodyHash(digests) !== header.body_hash) issues.push({ code: "body_hash_mismatch", message: "Body hash does not match header" });
  if (messageIds.every(isSha256Hex) && merkleRoot(messageIds) !== header.merkle_root) {
    issues.push({ code: "merkle_root_mismatch", message: "Merkle root does not match header" });
  }
  return { issues, messageIds, tombstones, contentBytes };
}

/** Verifies publisher signature and witness quorum for a certificate under an epoch configuration. */
export function verifyBlockCertificate(header: BlockHeader, cert: BlockCertificate, config: EpochConfig): BlockIssue[] {
  const issues: BlockIssue[] = [];
  const blockHash = computeBlockHash(header);
  if (cert?.type !== "block_certificate" || cert.protocol !== PROTOCOL || cert.version !== PROTOCOL_VERSION) {
    return [{ code: "certificate_kind", message: "Not an HMP v1 block certificate" }];
  }
  if (cert.block_hash !== blockHash || cert.height !== header.height || cert.epoch !== header.epoch || cert.network_id !== header.network_id) {
    issues.push({ code: "certificate_mismatch", message: "Certificate does not reference this block" });
  }
  if (header.epoch !== config.epoch) issues.push({ code: "epoch_mismatch", message: "Block epoch does not match governance epoch" });
  if (header.publisher_key_id !== keyIdOf(config.publisher_key)) issues.push({ code: "publisher_unauthorized", message: "Publisher is not authorized in this epoch" });
  if (!verifyPublisherSignature(config.publisher_key, blockHash, cert.publisher_signature)) {
    issues.push({ code: "publisher_signature", message: "Invalid publisher signature" });
  }
  const valid = countValidSignatures(cert.witness_signatures, config.witness_keys, SEP.WITNESS_SIG, fromHex(blockHash, 32));
  if (valid < config.witness_quorum) {
    issues.push({ code: "witness_quorum", message: `Only ${valid} valid witness signatures; quorum is ${config.witness_quorum}` });
  }
  return issues;
}
