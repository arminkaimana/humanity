/**
 * HMP 2 timestamp batching (HMP-2 Section 7.1): any node may commit to the identifiers it holds and obtain an
 * OpenTimestamps proof. Submission to calendars happens only when the operator configures a fetch function.
 */

import type { SqlDatabase } from "@humanity/database";
import { canonicalize, fromHex, toBase64url, v2 } from "@humanity/protocol";
import { parseOtsFile, serializeOtsFile, stamp, upgrade, verifyBitcoin, type BitcoinHeaderSource, type FetchFn } from "../ots.js";
import { AppError, iso, parseJsonColumn, type Clock } from "../util.js";

export interface TimestampDeps {
  db: SqlDatabase;
  network: string;
  clock: Clock;
  calendars: string[];
  fetchFn: FetchFn | null;
  headers: BitcoinHeaderSource | null;
  minConfirmations: number;
  /** Largest number of identifiers per commitment. */
  maxBatch?: number;
}

function toStdBase64(bytes: Uint8Array): string {
  const url = toBase64url(bytes).replace(/-/g, "+").replace(/_/g, "/");
  return url + "=".repeat((4 - (url.length % 4)) % 4);
}

export class TimestampService {
  constructor(private readonly d: TimestampDeps) {}

  /** Commits to every held identifier not yet covered, in batches. Returns the new commitment roots. */
  async prepare(): Promise<string[]> {
    const max = this.d.maxBatch ?? 10000;
    const roots: string[] = [];
    for (;;) {
      const rows = await this.d.db.all<{ id: string }>("SELECT id FROM hmp2_events WHERE timestamp_root IS NULL AND expires_at IS NULL ORDER BY seq LIMIT ?", [max]);
      if (rows.length === 0) return roots;
      const ids = v2.toIdSet(rows.map((r) => r.id));
      const commitment = v2.buildTimestampCommitment(this.d.network, ids);
      const digest = v2.timestampDigest(commitment);
      const now = iso(this.d.clock.now());
      const statements = [
        {
          sql: "INSERT OR IGNORE INTO hmp2_timestamps (root, network, count, ids_text, commitment_json, digest, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'not_submitted', ?, ?)",
          params: [commitment.merkle_root, this.d.network, ids.length, v2.formatIdList(ids), canonicalize(commitment), digest, now, now],
        },
      ];
      for (let i = 0; i < ids.length; i += 90) {
        const chunk = ids.slice(i, i + 90);
        statements.push({ sql: `UPDATE hmp2_events SET timestamp_root = ? WHERE id IN (${chunk.map(() => "?").join(",")})`, params: [commitment.merkle_root, ...chunk] as never });
      }
      await this.d.db.batch(statements);
      roots.push(commitment.merkle_root);
      if (rows.length < max) return roots;
    }
  }

  /** Submits prepared commitments to OpenTimestamps calendars. Does nothing without an operator-configured fetchFn. */
  async submit(): Promise<{ root: string; ok: boolean; detail: string }[]> {
    if (!this.d.fetchFn) return [];
    const rows = await this.d.db.all<{ root: string; digest: string }>("SELECT root, digest FROM hmp2_timestamps WHERE status = 'not_submitted' ORDER BY created_at");
    const out = [];
    for (const r of rows) {
      try {
        const { file, calendars, errors } = await stamp(fromHex(r.digest, 32), this.d.calendars, this.d.fetchFn);
        await this.d.db.run("UPDATE hmp2_timestamps SET status = 'pending', ots_proof = ?, calendars_json = ?, updated_at = ? WHERE root = ?", [
          serializeOtsFile(file),
          JSON.stringify(calendars),
          iso(this.d.clock.now()),
          r.root,
        ]);
        out.push({ root: r.root, ok: true, detail: errors.length ? `Partial: ${errors.join("; ")}` : `Submitted to ${calendars.length} calendar(s)` });
      } catch (error) {
        out.push({ root: r.root, ok: false, detail: (error as Error).message });
      }
    }
    return out;
  }

  /** Upgrades pending proofs and checks Bitcoin attestations against a header source when one is configured. */
  async refresh(): Promise<{ root: string; status: string; detail: string }[]> {
    const rows = await this.d.db.all<{ root: string; ots_proof: Uint8Array; calendars_json: string }>(
      "SELECT root, ots_proof, calendars_json FROM hmp2_timestamps WHERE status IN ('pending', 'bitcoin_included') AND ots_proof IS NOT NULL",
    );
    const out = [];
    for (const r of rows) {
      const file = parseOtsFile(new Uint8Array(r.ots_proof));
      if (this.d.fetchFn) await upgrade(file, this.d.fetchFn, parseJsonColumn<string[]>(r.calendars_json));
      const v = await verifyBitcoin(file, this.d.headers, this.d.minConfirmations);
      await this.d.db.run("UPDATE hmp2_timestamps SET status = ?, ots_proof = ?, bitcoin_block_height = ?, updated_at = ? WHERE root = ?", [
        v.status,
        serializeOtsFile(file),
        v.height,
        iso(this.d.clock.now()),
        r.root,
      ]);
      out.push({ root: r.root, status: v.status, detail: v.detail });
    }
    return out;
  }

  /** Timestamp proofs for one identifier: this node's own (when it has an .ots file) and proofs received from others. */
  async proofs(id: string): Promise<{ status: string | null; proofs: v2.TimestampProof[] }> {
    const own = await this.d.db.first<{ ids_text: string; commitment_json: string; ots_proof: Uint8Array | null; status: string }>(
      "SELECT t.ids_text, t.commitment_json, t.ots_proof, t.status FROM hmp2_events e JOIN hmp2_timestamps t ON t.root = e.timestamp_root WHERE e.id = ?",
      [id],
    );
    const proofs: v2.TimestampProof[] = [];
    if (own?.ots_proof) {
      const ids = v2.parseIdList(own.ids_text) ?? [];
      proofs.push({
        protocol: "HMP",
        version: 2,
        type: "timestamp_proof",
        id,
        commitment: JSON.parse(own.commitment_json) as v2.TimestampCommitment,
        inclusion_proof: v2.setInclusionProof(ids, id),
        ots: toStdBase64(new Uint8Array(own.ots_proof)),
      });
    }
    const received = await this.d.db.all<{ proof_json: string }>("SELECT proof_json FROM hmp2_timestamp_proofs WHERE id = ? ORDER BY received_at", [id]);
    for (const r of received) proofs.push(JSON.parse(r.proof_json) as v2.TimestampProof);
    return { status: own?.status ?? null, proofs };
  }

  /** Stores a timestamp proof made by someone else, after checking its HMP part, for an event this node holds. */
  async accept(value: unknown): Promise<{ id: string; root: string; digest: string }> {
    const digest = v2.verifyTimestampProofStructure(value);
    if (digest === null) throw new AppError(422, "invalid_timestamp_proof", "The timestamp proof does not verify");
    const proof = value as v2.TimestampProof;
    if (proof.commitment.network !== this.d.network) throw new AppError(422, "network_mismatch", "Proof for another network");
    const held = await this.d.db.first("SELECT 1 AS x FROM hmp2_events WHERE id = ?", [proof.id]);
    if (!held) throw new AppError(404, "not_found", "This node does not hold that event");
    await this.d.db.run("INSERT OR IGNORE INTO hmp2_timestamp_proofs (id, root, proof_json, received_at) VALUES (?, ?, ?, ?)", [
      proof.id,
      proof.commitment.merkle_root,
      canonicalize(proof),
      iso(this.d.clock.now()),
    ]);
    return { id: proof.id, root: proof.commitment.merkle_root, digest };
  }

  async list(): Promise<{ root: string; count: number; status: string; bitcoin_block_height: number | null; created_at: string }[]> {
    return this.d.db.all("SELECT root, count, status, bitcoin_block_height, created_at FROM hmp2_timestamps ORDER BY created_at DESC LIMIT 100");
  }

  /** Commitments and their files for archive export. */
  async exportFiles(): Promise<{ root: string; commitment: string; ids: string; ots: Uint8Array | null }[]> {
    const rows = await this.d.db.all<{ root: string; commitment_json: string; ids_text: string; ots_proof: Uint8Array | null }>(
      "SELECT root, commitment_json, ids_text, ots_proof FROM hmp2_timestamps ORDER BY root",
    );
    return rows.map((r) => ({ root: r.root, commitment: r.commitment_json, ids: r.ids_text, ots: r.ots_proof ? new Uint8Array(r.ots_proof) : null }));
  }
}
