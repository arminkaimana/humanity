/**
 * Serialized publication coordinator (Specification Sections 9.3–9.5).
 *
 * Block lifecycle: PREPARED -> CERTIFIED -> REPLICATED -> PUBLISHED.
 * Every step is persisted before the next one starts and every step is idempotent, so the coordinator can crash at
 * any point and resume by inspecting committed state. Only one block is in progress at a time. Final publication
 * stops (it never lowers the quorum) when Witness quorum or replication is unavailable.
 */

import type { SqlDatabase } from "@humanity/database";
import {
  PROTOCOL,
  PROTOCOL_VERSION,
  buildBlockHeader,
  canonicalBytes,
  computeBlockHash,
  countValidSignatures,
  fromHex,
  keyIdOf,
  signBlockAsPublisher,
  SEP,
  type BlockBody,
  type BlockCertificate,
  type BlockEntry,
  type BlockHeader,
  type GovernanceTransitionCertificate,
  type KeyPair,
  type KeySignature,
  type MessagePayload,
  type ModerationAttestation,
  replayGovernance,
} from "@humanity/protocol";
import type { ObjectStore } from "@humanity/storage";
import { indexStatements, writeBlock } from "./archive.js";
import type { NodeConfig } from "./config.js";
import type { WitnessApi } from "./witness.js";
import { AppError, iso, parseJsonColumn, randomId, type Clock } from "./util.js";

export interface WitnessEndpoint {
  name: string;
  /** Base URL when known; used to avoid contacting the same Witness twice. */
  url?: string;
  client: WitnessApi;
}

export interface CoordinatorDeps {
  db: SqlDatabase;
  config: NodeConfig;
  clock: Clock;
  publisher: KeyPair | null;
  witnesses: WitnessEndpoint[];
  /**
   * Additional Witnesses found at run time, for example from the candidacies of keys authorized in the current
   * epoch (Section 49.3). Endpoints are transport only: signatures are verified against the epoch configuration.
   */
  discoverWitnesses?: () => Promise<WitnessEndpoint[]>;
  /** Archive stores written by this operator (primary first). */
  archiveStores: ObjectStore[];
  transitions: () => Promise<GovernanceTransitionCertificate[]>;
  /** Emergency publication pause (Section 18.2). Stops new blocks; never deletes or alters history. */
  isPaused?: () => Promise<boolean>;
}

export interface TickResult {
  action: "none" | "created" | "certified" | "replicated" | "published" | "waiting" | "halted";
  height?: number;
  detail?: string;
}

interface BlockRow {
  height: number;
  epoch: number;
  block_hash: string;
  state: string;
  header_json: string;
  body_json: string;
  publisher_signature_json: string;
  witness_signatures_json: string;
  certificate_json: string | null;
  replicas_json: string;
  attempts: number;
}

export class PublicationCoordinator {
  private running: Promise<TickResult> | null = null;
  private readonly owner = randomId(8);

  constructor(private readonly d: CoordinatorDeps) {}

  /** Runs one step. Concurrent calls in the same process share the running step; a DB lease guards across processes. */
  tick(): Promise<TickResult> {
    if (!this.running) this.running = this.runExclusive().finally(() => (this.running = null));
    return this.running;
  }

  /** Runs steps until nothing more can be done right now. */
  async drain(maxSteps = 100): Promise<TickResult[]> {
    const results: TickResult[] = [];
    for (let i = 0; i < maxSteps; i++) {
      const r = await this.tick();
      results.push(r);
      if (r.action === "none" || r.action === "waiting" || r.action === "halted") break;
    }
    return results;
  }

  private async runExclusive(): Promise<TickResult> {
    const now = this.d.clock.now();
    const expires = iso(new Date(now.getTime() + 60_000));
    await this.d.db.run(
      `INSERT INTO leases (name, owner, expires_at) VALUES ('coordinator', ?, ?)
       ON CONFLICT(name) DO UPDATE SET owner = excluded.owner, expires_at = excluded.expires_at WHERE leases.expires_at < ? OR leases.owner = excluded.owner`,
      [this.owner, expires, iso(now)],
    );
    const lease = await this.d.db.first<{ owner: string }>("SELECT owner FROM leases WHERE name = 'coordinator'");
    if (lease?.owner !== this.owner) return { action: "waiting", detail: "Another coordinator holds the lease" };
    try {
      return await this.step();
    } finally {
      await this.d.db.run("UPDATE leases SET expires_at = ? WHERE name = 'coordinator' AND owner = ?", [iso(new Date(0)), this.owner]);
    }
  }

  private async step(): Promise<TickResult> {
    const pending = await this.d.db.first<BlockRow>("SELECT * FROM publication_blocks WHERE state != 'PUBLISHED' ORDER BY height LIMIT 1");
    if (pending) {
      switch (pending.state) {
        case "PREPARED":
          return this.certify(pending);
        case "CERTIFIED":
          return this.replicate(pending);
        case "REPLICATED":
          return this.publish(pending);
        default:
          return { action: "halted", height: pending.height, detail: `Unknown block state ${pending.state}` };
      }
    }
    return this.createBlock();
  }

  private async currentEpoch() {
    const gov = replayGovernance(this.d.config.genesis, await this.d.transitions());
    return { gov, epoch: gov.epochs[gov.epochs.length - 1]! };
  }

  private async createBlock(): Promise<TickResult> {
    if (!this.d.publisher) return { action: "none", detail: "This node is not a publisher" };
    if (await this.d.isPaused?.()) return { action: "none", detail: "Publication is paused by the operator" };
    const now = this.d.clock.now();
    const { epoch } = await this.currentEpoch();
    if (epoch.config.publisher_key !== this.d.publisher.publicKey) return { action: "halted", detail: "This node's key is not the publisher of the current epoch" };

    // Head = latest block known locally, either produced here or recovered into the index from the archive.
    const last = await this.d.db.first<BlockRow>("SELECT * FROM publication_blocks ORDER BY height DESC LIMIT 1");
    const indexed = await this.d.db.first<{ height: number; block_hash: string; last_message_sequence: number }>("SELECT height, block_hash, last_message_sequence FROM block_index ORDER BY height DESC LIMIT 1");
    const lastHeader = last ? parseJsonColumn<BlockHeader>(last.header_json) : null;
    const useIndex = indexed !== null && indexed.height > (lastHeader?.height ?? 0);
    const headHeight = useIndex ? indexed.height : (lastHeader?.height ?? 0);
    const headSequence = useIndex ? indexed.last_message_sequence : (lastHeader?.last_message_sequence ?? 0);
    const height = headHeight + 1;
    const previousHash = useIndex ? indexed.block_hash : (last?.block_hash ?? epoch.start_previous_hash);
    if (height < epoch.start_height) return { action: "halted", detail: "Local history is behind the governance epoch start" };
    if (height === epoch.start_height && previousHash !== epoch.start_previous_hash) return { action: "halted", detail: "Local head does not match the sealed history of the current epoch" };

    const p = this.d.config.publication;
    const candidates = await this.d.db.all<{ receipt_id: string; message_id: string; payload_json: string; author_signature: string | null; moderation_json: string; withdrawal_ends_at: string }>(
      `SELECT receipt_id, message_id, payload_json, author_signature, moderation_json, withdrawal_ends_at FROM submissions
       WHERE state = 'WITHDRAWAL_WINDOW' AND withdrawal_ends_at <= ? ORDER BY withdrawal_ends_at, receipt_id LIMIT ?`,
      [iso(now), p.maxMessagesPerBlock],
    );
    if (candidates.length === 0) return { action: "none" };
    const oldestWait = now.getTime() - Date.parse(candidates[0]!.withdrawal_ends_at);
    if (candidates.length < p.maxMessagesPerBlock && oldestWait < p.maxBlockIntervalMinutes * 60_000) return { action: "none", detail: "Waiting to fill the block" };

    const entries: BlockEntry[] = [];
    const receipts: string[] = [];
    let bytes = 0;
    const policies = epoch.config.moderation_policies;
    const operators = new Set(epoch.config.moderation_operator_keys.map(keyIdOf));
    for (const c of candidates) {
      const payload = JSON.parse(c.payload_json) as MessagePayload;
      const moderation = JSON.parse(c.moderation_json) as ModerationAttestation;
      if (!operators.has(moderation.operator_key_id) || !policies.some((x) => x.version === moderation.policy_version && x.digest === moderation.policy_digest)) {
        // Attestation no longer authorized (operator or policy rotated): send back to human review rather than publish.
        await this.d.db.run("UPDATE submissions SET state = 'MODERATION_PENDING', moderation_json = NULL, updated_at = ? WHERE receipt_id = ? AND state = 'WITHDRAWAL_WINDOW'", [iso(now), c.receipt_id]);
        continue;
      }
      const size = canonicalBytes(payload).length;
      if (bytes + size > p.maxBlockMessageBytes) break;
      bytes += size;
      entries.push({ message_id: c.message_id, payload, author_signature: c.author_signature, moderation });
      receipts.push(c.receipt_id);
    }
    if (entries.length === 0) return { action: "none" };

    const header = buildBlockHeader({
      networkId: this.d.config.genesis.network_id,
      epoch: epoch.config.epoch,
      height,
      previousBlockHash: previousHash,
      createdAt: iso(now),
      firstMessageSequence: headSequence + 1,
      publisherPublicKey: this.d.publisher.publicKey,
      entries,
    });
    const blockHash = computeBlockHash(header);
    const body: BlockBody = { protocol: PROTOCOL, version: PROTOCOL_VERSION, type: "message_block_body", entries };
    const signature = signBlockAsPublisher(this.d.publisher.secretKey, this.d.publisher.publicKey, blockHash);
    const nowIso = iso(now);
    const results = await this.d.db.batch([
      ...receipts.map((r, i) => ({
        sql: "UPDATE submissions SET state = 'BLOCK_ASSIGNED', block_height = ?, block_index = ?, updated_at = ? WHERE receipt_id = ? AND state = 'WITHDRAWAL_WINDOW'",
        params: [height, i, nowIso, r],
      })),
      {
        sql: `INSERT INTO publication_blocks (height, epoch, block_hash, state, header_json, body_json, publisher_signature_json, created_at, updated_at)
              VALUES (?, ?, ?, 'PREPARED', ?, ?, ?, ?, ?)`,
        params: [height, header.epoch, blockHash, JSON.stringify(header), JSON.stringify(body), JSON.stringify(signature), nowIso, nowIso],
      },
    ]);
    if (results.slice(0, receipts.length).some((n) => n !== 1)) {
      // A submission was withdrawn concurrently. Undo before anything leaves this node, then retry next tick.
      await this.d.db.batch([
        { sql: "DELETE FROM publication_blocks WHERE height = ? AND block_hash = ?", params: [height, blockHash] },
        { sql: "UPDATE submissions SET state = 'WITHDRAWAL_WINDOW', block_height = NULL, block_index = NULL WHERE block_height = ? AND state = 'BLOCK_ASSIGNED'", params: [height] },
      ]);
      return { action: "none", detail: "Concurrent withdrawal; block rebuilt next tick" };
    }
    await this.d.db.run("UPDATE submissions SET state = 'BLOCK_PREPARED' WHERE block_height = ? AND state = 'BLOCK_ASSIGNED'", [height]);
    return { action: "created", height };
  }

  private async witnessEndpoints(): Promise<WitnessEndpoint[]> {
    const list = [...this.d.witnesses];
    if (!this.d.discoverWitnesses) return list;
    const known = new Set(list.map((w) => w.url?.replace(/\/$/, "")).filter(Boolean));
    try {
      for (const w of await this.d.discoverWitnesses()) if (!w.url || !known.has(w.url)) list.push(w);
    } catch {
      // Discovery is best effort; configured Witnesses still work.
    }
    return list;
  }

  private async certifiedHistory(fromHeight: number, toHeight: number) {
    const rows = await this.d.db.all<BlockRow>("SELECT * FROM publication_blocks WHERE height > ? AND height < ? AND certificate_json IS NOT NULL ORDER BY height", [fromHeight, toHeight]);
    return rows.map((r) => ({ header: parseJsonColumn<BlockHeader>(r.header_json), body: parseJsonColumn<BlockBody>(r.body_json), certificate: parseJsonColumn<BlockCertificate>(r.certificate_json) }));
  }

  private async certify(row: BlockRow): Promise<TickResult> {
    const header = parseJsonColumn<BlockHeader>(row.header_json);
    const body = parseJsonColumn<BlockBody>(row.body_json);
    const publisherSignature = parseJsonColumn<KeySignature>(row.publisher_signature_json);
    const { epoch } = await this.currentEpoch();
    const signatures = new Map(parseJsonColumn<KeySignature[]>(row.witness_signatures_json).map((s) => [s.key_id, s]));
    const errors: string[] = [];
    await Promise.all(
      (await this.witnessEndpoints()).map(async (w) => {
        try {
          const status = await w.client.status();
          const catch_up = status.head_height < header.height - 1 ? await this.certifiedHistory(status.head_height, header.height) : undefined;
          const sig = await w.client.propose({ header, body, publisher_signature: publisherSignature, catch_up });
          signatures.set(sig.key_id, sig);
        } catch (error) {
          errors.push(`${w.name}: ${(error as Error).message}`);
        }
      }),
    );
    const list = [...signatures.values()];
    const valid = countValidSignatures(list, epoch.config.witness_keys, SEP.WITNESS_SIG, fromHex(row.block_hash, 32));
    const now = iso(this.d.clock.now());
    if (valid < epoch.config.witness_quorum) {
      await this.d.db.run("UPDATE publication_blocks SET witness_signatures_json = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE height = ?", [
        JSON.stringify(list),
        errors.join("; ").slice(0, 2000) || "Insufficient witness signatures",
        now,
        row.height,
      ]);
      return { action: "waiting", height: row.height, detail: `Witness quorum not reached: ${valid}/${epoch.config.witness_quorum}. ${errors.join("; ")}` };
    }
    const certificate: BlockCertificate = {
      protocol: PROTOCOL,
      version: PROTOCOL_VERSION,
      type: "block_certificate",
      network_id: header.network_id,
      epoch: header.epoch,
      height: header.height,
      block_hash: row.block_hash,
      publisher_signature: publisherSignature,
      witness_signatures: list.sort((a, b) => a.key_id.localeCompare(b.key_id)),
    };
    await this.d.db.batch([
      { sql: "UPDATE publication_blocks SET state = 'CERTIFIED', witness_signatures_json = ?, certificate_json = ?, last_error = NULL, updated_at = ? WHERE height = ? AND state = 'PREPARED'", params: [JSON.stringify(list), JSON.stringify(certificate), now, row.height] },
      { sql: "UPDATE submissions SET state = 'WITNESS_CERTIFIED', updated_at = ? WHERE block_height = ? AND state = 'BLOCK_PREPARED'", params: [now, row.height] },
    ]);
    return { action: "certified", height: row.height };
  }

  private async replicate(row: BlockRow): Promise<TickResult> {
    const block = { header: parseJsonColumn<BlockHeader>(row.header_json), body: parseJsonColumn<BlockBody>(row.body_json), certificate: parseJsonColumn<BlockCertificate>(row.certificate_json) };
    const replicas = new Set(parseJsonColumn<string[]>(row.replicas_json));
    const errors: string[] = [];
    for (const store of this.d.archiveStores) {
      try {
        await writeBlock(store, block);
        replicas.add(`store:${store.name}`);
      } catch (error) {
        errors.push(`${store.name}: ${(error as Error).message}`);
      }
    }
    for (const w of await this.witnessEndpoints()) {
      try {
        await w.client.deliverCertificate(block.certificate);
      } catch (error) {
        errors.push(`${w.name}: ${(error as Error).message}`);
      }
    }
    // Each certifying Witness persisted the complete body before signing (Section 9.2), so it holds an independent copy.
    for (const s of block.certificate.witness_signatures) replicas.add(`witness:${s.key_id}`);
    const independentCopies = [...replicas].filter((r) => r.startsWith("witness:")).length + (this.d.archiveStores.length > 0 && replicas.has(`store:${this.d.archiveStores[0]!.name}`) ? 1 : 0);
    const now = iso(this.d.clock.now());
    if (!replicas.has(`store:${this.d.archiveStores[0]?.name}`) || independentCopies < this.d.config.publication.minIndependentArchiveCopies) {
      await this.d.db.run("UPDATE publication_blocks SET replicas_json = ?, attempts = attempts + 1, last_error = ?, updated_at = ? WHERE height = ?", [JSON.stringify([...replicas]), errors.join("; ").slice(0, 2000), now, row.height]);
      return { action: "waiting", height: row.height, detail: `Replication incomplete (${independentCopies} copies). ${errors.join("; ")}` };
    }
    await this.d.db.batch([
      { sql: "UPDATE publication_blocks SET state = 'REPLICATED', replicas_json = ?, last_error = ?, updated_at = ? WHERE height = ? AND state = 'CERTIFIED'", params: [JSON.stringify([...replicas]), errors.length ? errors.join("; ").slice(0, 2000) : null, now, row.height] },
      { sql: "UPDATE submissions SET state = 'ARCHIVE_REPLICATED', updated_at = ? WHERE block_height = ? AND state = 'WITNESS_CERTIFIED'", params: [now, row.height] },
    ]);
    return { action: "replicated", height: row.height };
  }

  private async publish(row: BlockRow): Promise<TickResult> {
    const block = { header: parseJsonColumn<BlockHeader>(row.header_json), body: parseJsonColumn<BlockBody>(row.body_json), certificate: parseJsonColumn<BlockCertificate>(row.certificate_json) };
    const primary = this.d.archiveStores[0];
    if (!primary || !(await primary.exists(`blocks/${String(row.height).padStart(12, "0")}/${row.block_hash}/certificate.json`))) {
      throw new AppError(500, "replica_missing", "Primary archive copy missing; refusing to publish");
    }
    const now = iso(this.d.clock.now());
    await this.d.db.batch([
      ...indexStatements(block, row.block_hash),
      { sql: "UPDATE publication_blocks SET state = 'PUBLISHED', updated_at = ? WHERE height = ? AND state = 'REPLICATED'", params: [now, row.height] },
      { sql: "UPDATE submissions SET state = 'PUBLISHED', payload_json = '{}', updated_at = ? WHERE block_height = ? AND state = 'ARCHIVE_REPLICATED'", params: [now, row.height] },
    ]);
    return { action: "published", height: row.height };
  }

  async status(): Promise<{ in_progress: { height: number; state: string; attempts: number; last_error: string | null } | null; published_height: number }> {
    const p = await this.d.db.first<{ height: number; state: string; attempts: number; last_error: string | null }>("SELECT height, state, attempts, last_error FROM publication_blocks WHERE state != 'PUBLISHED' ORDER BY height LIMIT 1");
    const h = await this.d.db.first<{ h: number | null }>("SELECT MAX(height) AS h FROM block_index");
    return { in_progress: p, published_height: h?.h ?? 0 };
  }
}
