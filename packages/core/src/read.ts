/** Public read model: explorer queries, proofs, certificates, network status (Sections 15, 16, 21). */

import type { SqlDatabase, SqlValue } from "@humanity/database";
import {
  PROTOCOL,
  PROTOCOL_VERSION,
  anchorInclusionProof,
  inclusionPath,
  isTombstone,
  replayGovernance,
  type AnchorCommitment,
  type BlockBody,
  type BlockCertificate,
  type BlockEntry,
  type BlockHeader,
  type GovernanceTransitionCertificate,
  type MessageCertificate,
} from "@humanity/protocol";
import { archiveKeys, getJson, type ObjectStore } from "@humanity/storage";
import type { NodeConfig } from "./config.js";
import { AppError, parseJsonColumn } from "./util.js";

export interface MessageFilters {
  q?: string;
  language?: string;
  country?: string;
  category?: string;
  created_year?: number;
  recipient_year?: number;
  identity?: "anonymous" | "named";
  block?: number;
  lineage_tag?: string;
  author_key_id?: string;
  exclude_sealed?: boolean;
  cursor?: string;
  limit?: number;
  order?: "asc" | "desc";
}

export interface MessageSummary {
  message_id: string;
  sequence: number;
  block_height: number;
  created_at: string;
  language: string;
  country: string | null;
  category: string;
  recipient_type: string;
  recipient_year: number | null;
  identity_type: string;
  display_name: string | null;
  content: string | null;
  suppressed: string | null;
  /** Present for sealed family messages (Section 47): decrypt with the family key; content is then null. */
  sealed: { scheme: string; iv: string; ciphertext: string; nonce: string } | null;
}

const VERIFICATION_INSTRUCTIONS =
  "Verify offline: (1) obtain the network's genesis hash from an independent source, (2) run `humanity verify-message <certificate.json> --genesis-hash <hash>` " +
  "or `python3 -I humanity_verify.py certificate <certificate.json> --genesis-hash <hash>`. See PROTOCOL.md Section 10. " +
  "Verification proves integrity, inclusion in a Witness-certified block and, if present, Bitcoin timestamp evidence. It does not prove the author's identity or the truth of the content.";

export class ReadService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly store: ObjectStore,
    private readonly config: NodeConfig,
    private readonly transitions: () => Promise<GovernanceTransitionCertificate[]>,
  ) {}

  async listMessages(f: MessageFilters): Promise<{ items: MessageSummary[]; next_cursor: string | null }> {
    const where: string[] = [];
    const params: SqlValue[] = [];
    const add = (sql: string, ...values: SqlValue[]) => {
      where.push(sql);
      params.push(...values);
    };
    if (f.q) {
      const q = f.q.trim().toLowerCase().slice(0, 200).replace(/[%_\\]/g, (c) => `\\${c}`);
      if (q) add("search_text LIKE ? ESCAPE '\\'", `%${q}%`);
    }
    if (f.language) add("language = ?", f.language);
    if (f.country) add("country = ?", f.country);
    if (f.category) add("category = ?", f.category);
    if (f.created_year) add("created_year = ?", f.created_year);
    if (f.recipient_year) add("recipient_year = ?", f.recipient_year);
    if (f.identity === "anonymous") add("identity_type = 'anonymous'");
    if (f.identity === "named") add("identity_type != 'anonymous'");
    if (f.block) add("block_height = ?", f.block);
    if (f.lineage_tag) add("lineage_tag = ?", f.lineage_tag);
    if (f.author_key_id) add("author_key_id = ?", f.author_key_id);
    if (f.exclude_sealed) add("sealed_json IS NULL");
    const desc = f.order !== "asc";
    if (f.cursor) {
      const c = Number(f.cursor);
      if (!Number.isSafeInteger(c)) throw new AppError(400, "bad_cursor", "Invalid cursor");
      add(desc ? "sequence < ?" : "sequence > ?", c);
    }
    const limit = Math.min(Math.max(f.limit ?? 20, 1), 100);
    const rows = await this.db.all<Omit<MessageSummary, "sealed"> & { suppressed_scope: string | null; sealed_json: string | null }>(
      `SELECT message_id, sequence, block_height, created_at, language, country, category, recipient_type, recipient_year, identity_type, display_name, content, suppressed_scope, sealed_json
       FROM published_messages ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY sequence ${desc ? "DESC" : "ASC"} LIMIT ?`,
      [...params, limit + 1],
    );
    const items: MessageSummary[] = rows.slice(0, limit).map(({ suppressed_scope, sealed_json, ...r }) => ({
      ...r,
      content: suppressed_scope || sealed_json ? null : r.content,
      suppressed: suppressed_scope,
      sealed: sealed_json && !suppressed_scope ? (JSON.parse(sealed_json) as MessageSummary["sealed"]) : null,
    }));
    return { items, next_cursor: rows.length > limit ? String(items[items.length - 1]!.sequence) : null };
  }

  async randomMessage(): Promise<MessageSummary | null> {
    const max = await this.db.first<{ m: number | null }>("SELECT MAX(sequence) AS m FROM published_messages WHERE suppressed_scope IS NULL AND sealed_json IS NULL");
    if (!max?.m) return null;
    const pick = 1 + Math.floor(Math.random() * max.m);
    const r = await this.listMessages({ cursor: String(pick - 1), order: "asc", limit: 1, exclude_sealed: true });
    return r.items[0] ?? (await this.listMessages({ limit: 1, exclude_sealed: true })).items[0] ?? null;
  }

  private async blockFiles(height: number): Promise<{ header: BlockHeader; body: BlockBody; certificate: BlockCertificate; hash: string }> {
    const row = await this.db.first<{ block_hash: string }>("SELECT block_hash FROM block_index WHERE height = ?", [height]);
    if (!row) throw new AppError(404, "not_found", "Block not found");
    const header = await getJson<BlockHeader>(this.store, archiveKeys.blockHeader(height, row.block_hash));
    const body = await getJson<BlockBody>(this.store, archiveKeys.blockBody(height, row.block_hash));
    const certificate = await getJson<BlockCertificate>(this.store, archiveKeys.blockCertificate(height, row.block_hash));
    if (!header || !body || !certificate) throw new AppError(503, "archive_unavailable", "Archive object unavailable at this source");
    return { header, body, certificate, hash: row.block_hash };
  }

  async message(messageId: string) {
    if (!/^[0-9a-f]{64}$/.test(messageId)) throw new AppError(400, "bad_id", "Invalid message identifier");
    const row = await this.db.first<{ block_height: number; block_index: number; suppressed_scope: string | null }>("SELECT block_height, block_index, suppressed_scope FROM published_messages WHERE message_id = ?", [messageId]);
    if (!row) throw new AppError(404, "not_found", "Message not found among published messages");
    const b = await this.blockFiles(row.block_height);
    const entry = b.body.entries[row.block_index]!;
    const anchor = await this.anchorFor(b.hash, b.header.created_at.slice(0, 10));
    return {
      message_id: messageId,
      suppressed: row.suppressed_scope,
      entry: row.suppressed_scope || isTombstone(entry) ? null : (entry as BlockEntry),
      block: { height: b.header.height, hash: b.hash, epoch: b.header.epoch, created_at: b.header.created_at, witness_signatures: b.certificate.witness_signatures.length },
      anchor: anchor ? { date: anchor.date, status: anchor.status, bitcoin_block_height: anchor.bitcoin_block_height } : null,
    };
  }

  async proof(messageId: string) {
    const row = await this.db.first<{ block_height: number; block_index: number }>("SELECT block_height, block_index FROM published_messages WHERE message_id = ?", [messageId]);
    if (!row) throw new AppError(404, "not_found", "Message not found");
    const b = await this.blockFiles(row.block_height);
    const ids = b.body.entries.map((e) => e.message_id);
    return { message_id: messageId, block_hash: b.hash, merkle_root: b.header.merkle_root, inclusion_proof: { leaf_index: row.block_index, tree_size: ids.length, path: inclusionPath(ids, row.block_index) } };
  }

  private async anchorFor(blockHash: string, date: string) {
    const a = await this.db.first<{ date: string; status: string; commitment_json: string; ots_proof: Uint8Array | null; bitcoin_block_height: number | null }>("SELECT * FROM anchors WHERE date = ?", [date]);
    if (!a) return null;
    const commitment = parseJsonColumn<AnchorCommitment>(a.commitment_json);
    if (!commitment.block_hashes.includes(blockHash)) return null;
    return { ...a, commitment };
  }

  async certificate(messageId: string): Promise<MessageCertificate> {
    const row = await this.db.first<{ block_height: number; block_index: number; suppressed_scope: string | null }>("SELECT block_height, block_index, suppressed_scope FROM published_messages WHERE message_id = ?", [messageId]);
    if (!row) throw new AppError(404, "not_found", "Message not found");
    if (row.suppressed_scope === "distribution") throw new AppError(451, "suppressed", "This operator does not distribute this message's content");
    const b = await this.blockFiles(row.block_height);
    const entry = b.body.entries[row.block_index]!;
    if (isTombstone(entry)) throw new AppError(451, "redacted", "Content is not held at this source");
    const ids = b.body.entries.map((e) => e.message_id);
    const transitions = (await this.transitions()).filter((t) => t.transition.to_epoch <= b.header.epoch);
    const anchor = await this.anchorFor(b.hash, b.header.created_at.slice(0, 10));
    return {
      protocol: PROTOCOL,
      version: PROTOCOL_VERSION,
      type: "message_certificate",
      network_id: this.config.genesis.network_id,
      genesis: this.config.genesis,
      governance_transitions: transitions,
      entry: entry as BlockEntry,
      block_header: b.header,
      block_certificate: b.certificate,
      inclusion_proof: { leaf_index: row.block_index, tree_size: ids.length, path: inclusionPath(ids, row.block_index) },
      anchor: anchor
        ? {
            commitment: anchor.commitment,
            inclusion_proof: anchorInclusionProof(anchor.commitment, b.hash),
            ots_proof: anchor.ots_proof ? btoa(String.fromCharCode(...new Uint8Array(anchor.ots_proof))) : null,
            status: anchor.status,
          }
        : null,
      verification_instructions: VERIFICATION_INSTRUCTIONS,
    };
  }

  async blocks(cursor?: number, limit = 20) {
    const l = Math.min(Math.max(limit, 1), 100);
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT height, epoch, block_hash, previous_block_hash, created_at, message_count, first_message_sequence, last_message_sequence, merkle_root FROM block_index
       ${cursor ? "WHERE height < ?" : ""} ORDER BY height DESC LIMIT ?`,
      cursor ? [cursor, l + 1] : [l + 1],
    );
    return { items: rows.slice(0, l), next_cursor: rows.length > l ? String(rows[l - 1]!.height) : null };
  }

  async block(height: number) {
    const b = await this.blockFiles(height);
    return { header: b.header, certificate: b.certificate, block_hash: b.hash };
  }

  async blockByHash(hash: string) {
    const row = await this.db.first<{ height: number }>("SELECT height FROM block_index WHERE block_hash = ?", [hash]);
    if (!row) throw new AppError(404, "not_found", "Block not found");
    return this.blockFiles(row.height);
  }

  async head() {
    const row = await this.db.first<Record<string, unknown>>("SELECT height, block_hash, epoch, created_at, last_message_sequence FROM block_index ORDER BY height DESC LIMIT 1");
    return row ?? { height: 0, block_hash: replayGovernance(this.config.genesis, []).genesis_hash, epoch: 1, created_at: null, last_message_sequence: 0 };
  }

  /** Preservation metrics only (Section 21). All values come from verified records; nothing is estimated. */
  async networkStatus(extra: Record<string, unknown> = {}) {
    const gov = replayGovernance(this.config.genesis, await this.transitions());
    const counts = await this.db.first<{ messages: number; blocks: number; languages: number; countries: number }>(
      "SELECT (SELECT COUNT(*) FROM published_messages) AS messages, (SELECT COUNT(*) FROM block_index) AS blocks, (SELECT COUNT(DISTINCT language) FROM published_messages) AS languages, (SELECT COUNT(DISTINCT country) FROM published_messages WHERE country IS NOT NULL) AS countries",
    );
    const anchor = await this.db.first<Record<string, unknown>>("SELECT date, status, bitcoin_block_height FROM anchors WHERE status IN ('bitcoin_included','confirmed') ORDER BY date DESC LIMIT 1");
    const guardians = await this.db.first<{ full: number; partial: number; verified: number }>(
      "SELECT SUM(kind = 'full') AS full, SUM(kind != 'full') AS partial, SUM(receipt_consistent = 1) AS verified FROM guardian_registry WHERE status = 'active'",
    );
    const deposit = await this.db.first<Record<string, unknown>>("SELECT institution, deposited_at, verified_at FROM deposits WHERE status = 'verified' ORDER BY deposited_at DESC LIMIT 1");
    const current = gov.epochs[gov.epochs.length - 1]!;
    const enrolled = await this.db.all<{ public_key: string }>("SELECT public_key FROM witness_candidacies WHERE status = 'active'");
    const compromised = await this.db.all("SELECT key_id, role, compromised_since FROM key_compromise_notices ORDER BY issued_at");
    return {
      reported_key_compromises: compromised,
      network_id: this.config.genesis.network_id,
      genesis_hash: gov.genesis_hash,
      protocol_version: PROTOCOL_VERSION,
      governance_epoch: current.config.epoch,
      witnesses: current.config.witness_keys.length,
      witness_quorum: current.config.witness_quorum,
      witnesses_with_public_candidacy: enrolled.filter((c) => current.config.witness_keys.includes(c.public_key)).length,
      witness_candidacies_open: enrolled.filter((c) => !current.config.witness_keys.includes(c.public_key)).length,
      moderation_operators: current.config.moderation_operator_keys.length,
      moderation_centralization_warning: current.config.moderation_operator_keys.length < 2 ? "Only one moderation operator is authorized in this epoch (Specification Section 37.2)." : null,
      finalized_messages: counts?.messages ?? 0,
      certified_blocks: counts?.blocks ?? 0,
      languages: counts?.languages ?? 0,
      countries_disclosed: counts?.countries ?? 0,
      head: await this.head(),
      latest_bitcoin_timestamp: anchor,
      guardians: { full_self_reported: guardians?.full ?? 0, partial_self_reported: guardians?.partial ?? 0, with_consistent_receipts: guardians?.verified ?? 0 },
      latest_verified_deposit: deposit,
      withdrawal_window_hours: this.config.publication.withdrawalWindowHours,
      consent_version: this.config.consentVersion,
      moderation_policy_version: this.config.moderation.policy.version,
      moderation_mode: this.config.moderation.mode,
      moderation_mode_warning:
        this.config.moderation.mode === "legal_only"
          ? "Interim automated moderation: only illegal content is refused, sensitive content is accepted only as sealed family messages, and no human reviews submissions (Specification Section 48)."
          : null,
      genesis_test: null,
      ...extra,
    };
  }
}
