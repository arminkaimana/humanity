/**
 * Witness node (Specification Sections 9.1, 9.2, 9.6, 13.3).
 *
 * Before signing, a Witness validates the trust root, epoch, publisher signature, chain linkage, every message
 * identifier, the body hash and Merkle root, ordering and sequence continuity. It persists the full block body and
 * its signing decision before returning a signature, and it never signs two different blocks at the same height.
 */

import type { SqlDatabase } from "@humanity/database";
import {
  ChainVerifier,
  computeBlockHash,
  findEpoch,
  signBlockAsWitness,
  signEpochSeal,
  signTransition,
  validateHeaderShape,
  verifyBlockBody,
  verifyBlockCertificate,
  verifyPublisherSignature,
  type ArchiveBlock,
  type BlockBody,
  type BlockCertificate,
  type BlockHeader,
  type GenesisManifest,
  type GovernanceTransition,
  type GovernanceTransitionCertificate,
  type KeyPair,
  type KeySignature,
} from "@humanity/protocol";
import { archiveKeys, jsonBytes, type ObjectStore } from "@humanity/storage";
import { AppError, iso, parseJsonColumn, type Clock } from "./util.js";

export interface BlockProposal {
  header: BlockHeader;
  body: BlockBody;
  publisher_signature: KeySignature;
  /** Certified blocks the Witness is missing, in height order (lets a Witness that was offline catch up). */
  catch_up?: ArchiveBlock[];
}

export interface WitnessStatus {
  key_id: string;
  network_id: string;
  genesis_hash: string;
  head_height: number;
  head_hash: string;
  head_sequence: number;
  certified_height: number;
  sealed_epochs: number[];
  governance_epochs: number;
}

export interface WitnessApi {
  status(): Promise<WitnessStatus>;
  propose(p: BlockProposal): Promise<KeySignature>;
  deliverCertificate(c: BlockCertificate): Promise<void>;
}

interface HeadRow {
  height: number;
  block_hash: string;
  header_json: string;
}

export class WitnessService implements WitnessApi {
  private transitions: GovernanceTransitionCertificate[];

  constructor(
    private readonly db: SqlDatabase,
    private readonly store: ObjectStore,
    private readonly key: KeyPair,
    private readonly genesis: GenesisManifest,
    transitions: GovernanceTransitionCertificate[],
    private readonly clock: Clock,
  ) {
    this.transitions = [...transitions];
    // Validates the trust root immediately; throws if the pinned genesis or governance chain is invalid.
    new ChainVerifier(genesis, this.transitions);
  }

  /** Imports a newly completed governance transition (from the Witness operator, never from the publisher alone). */
  addTransition(cert: GovernanceTransitionCertificate): void {
    const next = [...this.transitions, cert];
    new ChainVerifier(this.genesis, next); // throws if invalid
    this.transitions = next;
  }

  private verifier(): ChainVerifier {
    return new ChainVerifier(this.genesis, this.transitions);
  }

  private async head(): Promise<{ height: number; hash: string; sequence: number }> {
    const row = await this.db.first<HeadRow>("SELECT height, block_hash, header_json FROM witness_blocks ORDER BY height DESC LIMIT 1");
    if (!row) return { height: 0, hash: this.verifier().governance.genesis_hash, sequence: 0 };
    const header = parseJsonColumn<BlockHeader>(row.header_json);
    return { height: row.height, hash: row.block_hash, sequence: header.last_message_sequence };
  }

  async status(): Promise<WitnessStatus> {
    const h = await this.head();
    const certified = await this.db.first<{ h: number | null }>("SELECT MAX(height) AS h FROM witness_blocks WHERE state = 'certified'");
    const seals = await this.db.all<{ epoch: number }>("SELECT epoch FROM witness_seals ORDER BY epoch");
    const gov = this.verifier().governance;
    return {
      key_id: this.key.keyId,
      network_id: this.genesis.network_id,
      genesis_hash: gov.genesis_hash,
      head_height: h.height,
      head_hash: h.hash,
      head_sequence: h.sequence,
      certified_height: certified?.h ?? 0,
      sealed_epochs: seals.map((s) => s.epoch),
      governance_epochs: gov.epochs.length,
    };
  }

  private async storeBlock(header: BlockHeader, body: BlockBody, certificate: BlockCertificate | null): Promise<void> {
    const hash = computeBlockHash(header);
    await this.store.putImmutable(archiveKeys.blockHeader(header.height, hash), jsonBytes(header));
    await this.store.putImmutable(archiveKeys.blockBody(header.height, hash), jsonBytes(body));
    if (certificate) await this.store.putImmutable(archiveKeys.blockCertificate(header.height, hash), jsonBytes(certificate));
  }

  private async catchUp(blocks: ArchiveBlock[]): Promise<void> {
    for (const b of blocks) {
      const h = await this.head();
      if (b.header.height <= h.height) continue;
      const v = this.verifier();
      v.resumeFrom(h.height, h.hash, h.sequence);
      const report = v.verifyNext(b);
      if (!report.ok) throw new AppError(422, "invalid_catch_up", `Catch-up block ${b.header.height} failed verification: ${report.issues.map((i) => i.code).join(", ")}`);
      await this.storeBlock(b.header, b.body, b.certificate);
      await this.db.run(
        "INSERT INTO witness_blocks (height, epoch, block_hash, header_json, certificate_json, state, created_at) VALUES (?, ?, ?, ?, ?, 'certified', ?)",
        [b.header.height, b.header.epoch, report.block_hash, JSON.stringify(b.header), JSON.stringify(b.certificate), iso(this.clock.now())],
      );
    }
  }

  async propose(p: BlockProposal): Promise<KeySignature> {
    const { header, body } = p;
    const shapeIssues = validateHeaderShape(header, this.genesis.network_id);
    if (shapeIssues.length > 0) throw new AppError(422, "invalid_header", shapeIssues.map((i) => i.message).join("; "));
    const blockHash = computeBlockHash(header);

    // Idempotency and equivocation protection: one decision per (epoch, height), persisted.
    const prior = await this.db.first<{ block_hash: string; signature_json: string }>("SELECT block_hash, signature_json FROM witness_decisions WHERE epoch = ? AND height = ?", [header.epoch, header.height]);
    if (prior) {
      if (prior.block_hash === blockHash) return parseJsonColumn<KeySignature>(prior.signature_json);
      await this.db.run(
        "INSERT INTO witness_equivocation_evidence (epoch, height, signed_hash, conflicting_hash, conflicting_header_json, received_at) VALUES (?, ?, ?, ?, ?, ?)",
        [header.epoch, header.height, prior.block_hash, blockHash, JSON.stringify(header), iso(this.clock.now())],
      );
      throw new AppError(409, "equivocation", `Already signed a different block at epoch ${header.epoch}, height ${header.height}`);
    }
    const signedHigher = await this.db.first("SELECT 1 AS x FROM witness_decisions WHERE height >= ? AND block_hash != ? LIMIT 1", [header.height, blockHash]);
    if (signedHigher) throw new AppError(409, "conflicting_history", "A different block at this or a later height was already signed");

    const seal = await this.db.first<{ last_height: number }>("SELECT last_height FROM witness_seals WHERE epoch = ?", [header.epoch]);
    if (seal) throw new AppError(409, "epoch_sealed", `Epoch ${header.epoch} is sealed`);

    if (p.catch_up?.length) await this.catchUp(p.catch_up);
    const h = await this.head();
    if (header.height !== h.height + 1) throw new AppError(409, "not_next", `Witness head is ${h.height}; expected proposal for height ${h.height + 1}`);
    if (header.previous_block_hash !== h.hash) throw new AppError(422, "chain_break", "Proposal does not extend the Witness's verified history");
    if (header.first_message_sequence !== h.sequence + 1) throw new AppError(422, "sequence_gap", "Message sequence is not continuous");

    const gov = this.verifier().governance;
    const epoch = findEpoch(gov, header.height);
    if (!epoch || epoch.config.epoch !== header.epoch) throw new AppError(422, "wrong_epoch", "Block epoch does not match the governance epoch for this height");
    if (epoch.end_height !== null) throw new AppError(409, "epoch_closed", "Epoch already ended by a governance transition");
    if (header.height === epoch.start_height && header.previous_block_hash !== epoch.start_previous_hash) throw new AppError(422, "epoch_boundary", "First block of epoch does not extend the sealed history");
    if (!verifyPublisherSignature(epoch.config.publisher_key, blockHash, p.publisher_signature)) throw new AppError(422, "publisher_signature", "Invalid or unauthorized publisher signature");
    const bodyResult = verifyBlockBody(header, body, { moderationOperatorKeys: epoch.config.moderation_operator_keys, moderationPolicies: epoch.config.moderation_policies });
    if (bodyResult.issues.length > 0) throw new AppError(422, "invalid_body", bodyResult.issues.map((i) => `${i.code}${i.message_id ? `(${i.message_id.slice(0, 12)})` : ""}`).join(", "));
    if (bodyResult.tombstones > 0) throw new AppError(422, "tombstone_in_proposal", "New blocks must contain complete entries");

    // Persist the block body, then the decision, then return the signature.
    await this.storeBlock(header, body, null);
    const signature = signBlockAsWitness(this.key.secretKey, this.key.publicKey, blockHash);
    const now = iso(this.clock.now());
    await this.db.batch([
      { sql: "INSERT INTO witness_decisions (epoch, height, block_hash, signature_json, decided_at) VALUES (?, ?, ?, ?, ?)", params: [header.epoch, header.height, blockHash, JSON.stringify(signature), now] },
      { sql: "INSERT INTO witness_blocks (height, epoch, block_hash, header_json, certificate_json, state, created_at) VALUES (?, ?, ?, ?, NULL, 'signed', ?)", params: [header.height, header.epoch, blockHash, JSON.stringify(header), now] },
    ]);
    return signature;
  }

  async deliverCertificate(c: BlockCertificate): Promise<void> {
    const row = await this.db.first<{ header_json: string; state: string }>("SELECT header_json, state FROM witness_blocks WHERE height = ? AND block_hash = ?", [c.height, c.block_hash]);
    if (!row) throw new AppError(404, "unknown_block", "Witness does not hold this block");
    const header = parseJsonColumn<BlockHeader>(row.header_json);
    const epoch = findEpoch(this.verifier().governance, header.height);
    if (!epoch) throw new AppError(422, "no_epoch", "No epoch for block");
    const issues = verifyBlockCertificate(header, c, epoch.config);
    if (issues.length > 0) throw new AppError(422, "invalid_certificate", issues.map((i) => i.code).join(", "));
    if (row.state === "certified") return;
    await this.store.putImmutable(archiveKeys.blockCertificate(header.height, c.block_hash), jsonBytes(c));
    await this.db.run("UPDATE witness_blocks SET state = 'certified', certificate_json = ? WHERE height = ?", [JSON.stringify(c), c.height]);
  }

  /**
   * Seals an epoch (Section 13.3). Refuses to seal below a height this Witness already signed in that epoch.
   * After sealing, the Witness rejects further proposals in that epoch.
   */
  async sealEpoch(epoch: number, lastHeight: number, lastBlockHash: string): Promise<KeySignature> {
    const higher = await this.db.first<{ height: number }>("SELECT MAX(height) AS height FROM witness_decisions WHERE epoch = ?", [epoch]);
    if (higher?.height !== null && higher?.height !== undefined && higher.height > lastHeight) {
      throw new AppError(409, "seal_contradiction", `Already signed height ${higher.height} in epoch ${epoch}`);
    }
    if (lastHeight > 0) {
      const known = await this.db.first<{ block_hash: string }>("SELECT block_hash FROM witness_blocks WHERE height = ?", [lastHeight]);
      if (known && known.block_hash !== lastBlockHash) throw new AppError(409, "seal_contradiction", "Seal references a block different from the one this Witness holds");
    }
    const existing = await this.db.first<{ last_height: number; last_block_hash: string; signature_json: string }>("SELECT * FROM witness_seals WHERE epoch = ?", [epoch]);
    if (existing) {
      if (existing.last_height !== lastHeight || existing.last_block_hash !== lastBlockHash) throw new AppError(409, "already_sealed", "Epoch already sealed differently");
      return parseJsonColumn<KeySignature>(existing.signature_json);
    }
    const sig = signEpochSeal(this.key.secretKey, this.key.publicKey, { network_id: this.genesis.network_id, epoch, last_height: lastHeight, last_block_hash: lastBlockHash });
    await this.db.run("INSERT INTO witness_seals (epoch, last_height, last_block_hash, signature_json, sealed_at) VALUES (?, ?, ?, ?, ?)", [epoch, lastHeight, lastBlockHash, JSON.stringify(sig), iso(this.clock.now())]);
    return sig;
  }

  /** Signs a governance transition only after durably sealing the epoch it ends. */
  async signGovernanceTransition(t: GovernanceTransition): Promise<KeySignature> {
    if (t.network_id !== this.genesis.network_id) throw new AppError(422, "wrong_network", "Transition for another network");
    await this.sealEpoch(t.from_epoch, t.last_finalized_height, t.last_finalized_block_hash);
    return signTransition(this.key.secretKey, this.key.publicKey, t);
  }

  /** Iterates all verified blocks this Witness holds (used for recovery and Genesis Test). */
  async *blocks(): AsyncIterable<ArchiveBlock> {
    const rows = await this.db.all<{ height: number; block_hash: string }>("SELECT height, block_hash FROM witness_blocks WHERE state = 'certified' ORDER BY height");
    for (const r of rows) {
      const get = async <T>(key: string) => JSON.parse(new TextDecoder().decode((await this.store.get(key))!)) as T;
      yield {
        header: await get<BlockHeader>(archiveKeys.blockHeader(r.height, r.block_hash)),
        body: await get<BlockBody>(archiveKeys.blockBody(r.height, r.block_hash)),
        certificate: await get<BlockCertificate>(archiveKeys.blockCertificate(r.height, r.block_hash)),
      };
    }
  }
}

/** HTTP client for a remote Witness. Proposals are self-authenticating through the publisher signature. */
export class HttpWitnessClient implements WitnessApi {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private async call<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
    const text = await res.text();
    if (!res.ok) {
      let message = text;
      try {
        message = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text;
      } catch {
        /* keep raw text */
      }
      throw new AppError(res.status, "witness_error", `Witness ${this.baseUrl}: ${message}`);
    }
    return (text ? JSON.parse(text) : null) as T;
  }

  status(): Promise<WitnessStatus> {
    return this.call("/v1/witness/status");
  }
  propose(p: BlockProposal): Promise<KeySignature> {
    return this.call("/v1/witness/proposals", { method: "POST", body: JSON.stringify(p) });
  }
  async deliverCertificate(c: BlockCertificate): Promise<void> {
    await this.call("/v1/witness/certificates", { method: "POST", body: JSON.stringify(c) });
  }
}
