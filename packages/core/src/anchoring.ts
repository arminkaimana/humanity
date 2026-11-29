/** Daily Bitcoin timestamp anchoring through OpenTimestamps (Specification Section 10). */

import type { SqlDatabase } from "@humanity/database";
import { SEP, anchorDigest, buildAnchorCommitment, canonicalBytes, domainInput, fromHex, type AnchorCommitment } from "@humanity/protocol";
import { archiveKeys, jsonBytes, type ObjectStore } from "@humanity/storage";
import { parseOtsFile, serializeOtsFile, stamp, upgrade, verifyBitcoin, type BitcoinHeaderSource, type FetchFn } from "./ots.js";
import { iso, parseJsonColumn, type Clock } from "./util.js";

export interface AnchoringDeps {
  db: SqlDatabase;
  store: ObjectStore;
  clock: Clock;
  networkId: string;
  calendars: string[];
  fetchFn: FetchFn | null;
  headers: BitcoinHeaderSource | null;
  minConfirmations: number;
}

export class AnchoringService {
  constructor(private readonly d: AnchoringDeps) {}

  /** The exact bytes whose SHA-256 is timestamped: UTF8("HMP:ANCHOR:1") || 0x00 || JCS(commitment). */
  static anchoredFile(c: AnchorCommitment): Uint8Array {
    return domainInput(SEP.ANCHOR, canonicalBytes(c));
  }

  /** Builds commitments for every completed UTC day with published blocks that is not yet anchored. */
  async prepare(): Promise<string[]> {
    const today = iso(this.d.clock.now()).slice(0, 10);
    const rows = await this.d.db.all<{ d: string }>(
      "SELECT DISTINCT substr(created_at, 1, 10) AS d FROM block_index WHERE substr(created_at, 1, 10) < ? AND substr(created_at, 1, 10) NOT IN (SELECT date FROM anchors) ORDER BY d",
      [today],
    );
    const created: string[] = [];
    for (const { d } of rows) {
      const blocks = await this.d.db.all<{ block_hash: string }>("SELECT block_hash FROM block_index WHERE substr(created_at, 1, 10) = ? ORDER BY height", [d]);
      const commitment = buildAnchorCommitment(this.d.networkId, d, blocks.map((b) => b.block_hash));
      await this.d.store.putImmutable(archiveKeys.anchorCommitment(d), jsonBytes(commitment));
      const now = iso(this.d.clock.now());
      await this.d.db.batch([
        { sql: "INSERT OR IGNORE INTO anchors (date, commitment_json, digest, status, created_at, updated_at) VALUES (?, ?, ?, 'not_submitted', ?, ?)", params: [d, JSON.stringify(commitment), anchorDigest(commitment), now, now] },
        { sql: "UPDATE block_index SET anchor_date = ? WHERE substr(created_at, 1, 10) = ?", params: [d, d] },
      ]);
      created.push(d);
    }
    return created;
  }

  /** Submits not-yet-submitted commitments to calendars. Requires explicit operator configuration (fetchFn). */
  async submit(): Promise<{ date: string; ok: boolean; detail: string }[]> {
    if (!this.d.fetchFn) return [];
    const rows = await this.d.db.all<{ date: string; digest: string }>("SELECT date, digest FROM anchors WHERE status = 'not_submitted' ORDER BY date");
    const out = [];
    for (const r of rows) {
      try {
        const { file, calendars, errors } = await stamp(fromHex(r.digest, 32), this.d.calendars, this.d.fetchFn);
        const bytes = serializeOtsFile(file);
        const now = iso(this.d.clock.now());
        await this.d.db.run("UPDATE anchors SET status = 'pending', ots_proof = ?, calendars_json = ?, updated_at = ? WHERE date = ?", [bytes, JSON.stringify(calendars), now, r.date]);
        out.push({ date: r.date, ok: true, detail: errors.length ? `Partial: ${errors.join("; ")}` : `Submitted to ${calendars.length} calendar(s)` });
      } catch (error) {
        out.push({ date: r.date, ok: false, detail: (error as Error).message });
      }
    }
    return out;
  }

  /** Upgrades pending proofs and re-verifies them against Bitcoin headers when a header source is configured. */
  async refresh(): Promise<{ date: string; status: string; detail: string }[]> {
    const rows = await this.d.db.all<{ date: string; ots_proof: Uint8Array; status: string; calendars_json: string }>(
      "SELECT date, ots_proof, status, calendars_json FROM anchors WHERE status IN ('pending','bitcoin_included','confirmed','reorganization_detected') AND ots_proof IS NOT NULL",
    );
    const out = [];
    for (const r of rows) {
      const file = parseOtsFile(new Uint8Array(r.ots_proof));
      if (this.d.fetchFn) await upgrade(file, this.d.fetchFn, parseJsonColumn<string[]>(r.calendars_json));
      const v = await verifyBitcoin(file, this.d.headers, this.d.minConfirmations);
      let status: string = v.status;
      if (r.status === "confirmed" && v.status === "verification_failed") status = "reorganization_detected";
      const bytes = serializeOtsFile(file);
      await this.d.db.run("UPDATE anchors SET status = ?, ots_proof = ?, bitcoin_block_height = ?, last_checked_at = ?, updated_at = ? WHERE date = ?", [
        status,
        bytes,
        v.height,
        iso(this.d.clock.now()),
        iso(this.d.clock.now()),
        r.date,
      ]);
      if (status === "confirmed") {
        try {
          await this.d.store.putImmutable(archiveKeys.anchorProof(r.date), bytes);
        } catch {
          /* an earlier confirmed proof is already archived; immutable copies are never replaced */
        }
      }
      out.push({ date: r.date, status, detail: v.detail });
    }
    return out;
  }

  async list(): Promise<Record<string, unknown>[]> {
    return this.d.db.all("SELECT date, digest, status, bitcoin_block_height, last_checked_at FROM anchors ORDER BY date DESC LIMIT 100");
  }
}
