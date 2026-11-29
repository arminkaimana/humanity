/**
 * Independent verification of the archive and of individual message certificates.
 * Streaming: blocks are verified one at a time, so the archive never needs to be held in memory.
 */

import { verifyBlockInAnchor, type AnchorCommitment } from "./anchor.js";
import {
  computeBlockHash,
  validateHeaderShape,
  verifyBlockBody,
  verifyBlockCertificate,
  type BlockBody,
  type BlockCertificate,
  type BlockEntry,
  type BlockHeader,
  type BlockIssue,
} from "./block.js";
import { PROTOCOL, PROTOCOL_VERSION } from "./constants.js";
import {
  computeGenesisHash,
  replayGovernance,
  type EpochRecord,
  type GenesisManifest,
  type GovernanceState,
  type GovernanceTransitionCertificate,
} from "./governance.js";
import { verifyInclusion, type InclusionProof } from "./merkle.js";

export interface ArchiveBlock {
  header: BlockHeader;
  body: BlockBody;
  certificate: BlockCertificate;
}

export interface BlockReport {
  height: number;
  block_hash: string;
  ok: boolean;
  issues: BlockIssue[];
  message_ids: string[];
  tombstones: number;
}

export interface ArchiveReport {
  ok: boolean;
  genesis_hash: string;
  blocks: number;
  messages: number;
  tombstones: number;
  head_height: number;
  head_hash: string;
  issues: { height: number; code: string; message: string; message_id?: string }[];
}

export function findEpoch(state: GovernanceState, height: number): EpochRecord | undefined {
  return state.epochs.find((e) => height >= e.start_height && (e.end_height === null || height <= e.end_height));
}

export class ChainVerifier {
  readonly governance: GovernanceState;
  private expectedHeight = 1;
  private previousHash: string;
  private lastSequence = 0;
  private lastCreatedAt = "";
  private readonly report: ArchiveReport;

  constructor(genesis: GenesisManifest, transitions: readonly GovernanceTransitionCertificate[] = []) {
    this.governance = replayGovernance(genesis, transitions);
    this.previousHash = this.governance.genesis_hash;
    this.report = {
      ok: true,
      genesis_hash: this.governance.genesis_hash,
      blocks: 0,
      messages: 0,
      tombstones: 0,
      head_height: 0,
      head_hash: this.governance.genesis_hash,
      issues: [],
    };
  }

  /** Continues verification after an already verified prefix of the chain (used by Witnesses and Guardians). */
  resumeFrom(height: number, blockHash: string, lastSequence: number): void {
    this.expectedHeight = height + 1;
    this.previousHash = blockHash;
    this.lastSequence = lastSequence;
    this.report.head_height = height;
    this.report.head_hash = blockHash;
  }

  get nextHeight(): number {
    return this.expectedHeight;
  }

  get headHash(): string {
    return this.previousHash;
  }

  get headSequence(): number {
    return this.lastSequence;
  }

  /** Verifies the next block in order. The verifier state advances even when issues are found, so all problems are reported. */
  verifyNext(block: ArchiveBlock): BlockReport {
    const { header, body, certificate } = block;
    const issues: BlockIssue[] = [...validateHeaderShape(header, this.governance.network_id)];
    const blockHash = issues.length === 0 ? computeBlockHash(header) : "";
    if (header.height !== this.expectedHeight) issues.push({ code: "height_gap", message: `Expected height ${this.expectedHeight}, found ${header.height}` });
    if (header.previous_block_hash !== this.previousHash) issues.push({ code: "chain_break", message: "previous_block_hash does not match the preceding block" });
    if (header.first_message_sequence !== this.lastSequence + 1) issues.push({ code: "sequence_gap", message: "Message sequence is not continuous" });
    if (typeof header.created_at === "string" && header.created_at < this.lastCreatedAt) issues.push({ code: "timestamp_regression", message: "Block created_at is earlier than the preceding block" });
    const epoch = findEpoch(this.governance, header.height);
    let messageIds: string[] = [];
    let tombstones = 0;
    if (!epoch) {
      issues.push({ code: "no_epoch", message: "No governance epoch covers this height" });
    } else if (issues.length === 0 || blockHash) {
      if (header.height === epoch.start_height && header.previous_block_hash !== epoch.start_previous_hash) {
        issues.push({ code: "epoch_boundary", message: "First block of the epoch does not extend the sealed history" });
      }
      issues.push(...verifyBlockCertificate(header, certificate, epoch.config));
      const body_result = verifyBlockBody(header, body, {
        moderationOperatorKeys: epoch.config.moderation_operator_keys,
        moderationPolicies: epoch.config.moderation_policies,
      });
      issues.push(...body_result.issues);
      messageIds = body_result.messageIds;
      tombstones = body_result.tombstones;
    }
    const ok = issues.length === 0;
    for (const i of issues) this.report.issues.push({ height: header?.height ?? -1, ...i });
    if (!ok) this.report.ok = false;
    this.report.blocks++;
    this.report.messages += messageIds.length;
    this.report.tombstones += tombstones;
    this.report.head_height = header.height;
    this.report.head_hash = blockHash || this.previousHash;
    this.expectedHeight = header.height + 1;
    this.previousHash = blockHash || this.previousHash;
    this.lastSequence = header.last_message_sequence;
    if (typeof header.created_at === "string" && header.created_at > this.lastCreatedAt) this.lastCreatedAt = header.created_at;
    return { height: header.height, block_hash: blockHash, ok, issues, message_ids: messageIds, tombstones };
  }

  finish(): ArchiveReport {
    return { ...this.report, issues: [...this.report.issues] };
  }
}

export async function verifyArchiveStream(
  genesis: GenesisManifest,
  transitions: readonly GovernanceTransitionCertificate[],
  blocks: AsyncIterable<ArchiveBlock> | Iterable<ArchiveBlock>,
): Promise<ArchiveReport> {
  const v = new ChainVerifier(genesis, transitions);
  for await (const b of blocks) v.verifyNext(b);
  return v.finish();
}

export interface MessageCertificate {
  protocol: "HMP";
  version: 1;
  type: "message_certificate";
  network_id: string;
  genesis: GenesisManifest;
  governance_transitions: GovernanceTransitionCertificate[];
  entry: BlockEntry;
  block_header: BlockHeader;
  block_certificate: BlockCertificate;
  inclusion_proof: InclusionProof;
  anchor: {
    commitment: AnchorCommitment;
    inclusion_proof: InclusionProof;
    /** Base64 OpenTimestamps proof, if available. Verified separately with OpenTimestamps tooling. */
    ots_proof: string | null;
    status: string;
  } | null;
  verification_instructions: string;
}

export interface CertificateCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export interface CertificateVerification {
  ok: boolean;
  message_id: string;
  block_hash: string;
  genesis_hash: string;
  trusted_genesis: boolean | null;
  checks: CertificateCheck[];
}

/**
 * Verifies a message certificate without contacting any server.
 * `trustedGenesisHash` should come from an independently retained reference; when omitted, trust in the genesis is reported as unknown.
 */
export function verifyMessageCertificate(cert: MessageCertificate, trustedGenesisHash?: string): CertificateVerification {
  const checks: CertificateCheck[] = [];
  const add = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
  let genesisHash = "";
  let state: GovernanceState | undefined;
  try {
    genesisHash = computeGenesisHash(cert.genesis);
    state = replayGovernance(cert.genesis, cert.governance_transitions ?? []);
    add("governance", true, `Governance chain valid: ${state.epochs.length} epoch(s)`);
  } catch (error) {
    add("governance", false, (error as Error).message);
  }
  const trusted = trustedGenesisHash === undefined ? null : trustedGenesisHash === genesisHash;
  if (trusted !== null) add("trusted_genesis", trusted, trusted ? "Genesis matches the trusted reference" : "Genesis does not match the trusted reference");

  const header = cert.block_header;
  const headerIssues = validateHeaderShape(header, cert.genesis?.network_id);
  add("block_header", headerIssues.length === 0, headerIssues.map((i) => i.message).join("; ") || "Header well-formed");
  const blockHash = headerIssues.length === 0 ? computeBlockHash(header) : "";

  const entry = cert.entry;
  let messageId = entry?.message_id ?? "";
  try {
    // The body hash covers all entries of the block, so the entry is checked on its own:
    // payload rules, identifier, author and moderation attestations.
    const epoch = state ? findEpoch(state, header.height) : undefined;
    if (!epoch) throw new Error("No epoch covers the block height");
    const single = verifyBlockBody(
      { ...header, message_count: 1, merkle_root: "", body_hash: "" } as BlockHeader,
      { protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "message_block_body", entries: [entry] },
      { moderationOperatorKeys: epoch.config.moderation_operator_keys, moderationPolicies: epoch.config.moderation_policies },
    );
    const entryIssues = single.issues.filter((i) => i.code !== "body_hash_mismatch" && i.code !== "merkle_root_mismatch");
    add("message", entryIssues.length === 0, entryIssues.map((i) => i.message).join("; ") || "Payload, identifier and attestations valid");
    messageId = entry.message_id;
    const certIssues = verifyBlockCertificate(header, cert.block_certificate, epoch.config);
    add("block_certificate", certIssues.length === 0, certIssues.map((i) => i.message).join("; ") || "Publisher signature and witness quorum valid");
  } catch (error) {
    add("message", false, (error as Error).message);
  }
  add(
    "inclusion",
    blockHash !== "" &&
      cert.inclusion_proof?.tree_size === header.message_count &&
      verifyInclusion(messageId, cert.inclusion_proof, header.merkle_root),
    "Merkle inclusion of the message in the block",
  );
  if (cert.anchor) {
    const anchored = verifyBlockInAnchor(cert.anchor.commitment, blockHash, cert.anchor.inclusion_proof);
    add("anchor_commitment", anchored, `Block included in anchor commitment of ${cert.anchor.commitment?.date}; OpenTimestamps status: ${cert.anchor.status}`);
  }
  const ok = checks.every((c) => c.ok);
  return { ok, message_id: messageId, block_hash: blockHash, genesis_hash: genesisHash, trusted_genesis: trusted, checks };
}
