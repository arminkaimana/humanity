/**
 * Participant enrollment (Specification Section 49): open, self-signed entry points for Witness candidates and
 * Guardians. Nothing here grants protocol authority; it collects public, verifiable offers and discovery hints.
 *
 *   - Witness candidacies are published for review. A candidate becomes a Witness only through a governance
 *     transition signed by the current Witness quorum and accepted by the candidate's key.
 *   - Once a candidate's key is authorized in the current epoch, its candidacy endpoint is used as the transport
 *     address for block proposals. Signatures are always verified against the epoch configuration, so a wrong or
 *     malicious endpoint can only fail to answer, never forge authority.
 *   - Guardian announcements are optional discovery hints. Availability receipts are compared with this node's own
 *     history; the result is reported, never trusted blindly.
 */

import type { SqlDatabase } from "@humanity/database";
import {
  formatTimestamp,
  keyIdOf,
  replayGovernance,
  verifyEnrollment,
  type AvailabilityReceipt,
  type GovernanceTransitionCertificate,
  type GuardianAnnouncement,
  type SignedRecord,
  type WitnessCandidacy,
} from "@humanity/protocol";
import type { NodeConfig } from "./config.js";
import type { WitnessEndpoint } from "./publication.js";
import { HttpWitnessClient } from "./witness.js";
import { AppError, day, hmacHex, iso, type Clock } from "./util.js";

export const ENROLLMENT_RULES = {
  /** Records dated further in the future are refused (clock skew allowance). */
  maxFutureSkewMinutes: 10,
  /** Records older than this are refused, so that old records cannot be replayed to undo a newer one. */
  maxAgeDays: 7,
  /** Enrollment records accepted per client per day. */
  dailyLimitPerClient: 30,
} as const;

export interface EnrollmentResult {
  type: "witness_candidacy" | "guardian_announcement" | "availability_receipt";
  key_id: string;
  status: string;
  /** For availability receipts: whether the claimed head matches this node's history. */
  consistent?: boolean | null;
  next: string;
}

export class EnrollmentService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly config: NodeConfig,
    private readonly clock: Clock,
    private readonly transitions: () => Promise<GovernanceTransitionCertificate[]>,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  private get strictEndpoints(): boolean {
    return this.config.environment === "production" || this.config.environment === "staging";
  }

  private async rateLimit(clientIdentifier: string, now: Date): Promise<void> {
    const bucket = `enroll:${hmacHex(`${this.config.abuse.abuseSecret}:${day(now)}`, clientIdentifier)}`;
    await this.db.run("INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1", [
      bucket,
      iso(new Date(now.getTime() + 48 * 3600_000)),
    ]);
    const row = await this.db.first<{ count: number }>("SELECT count FROM rate_limits WHERE bucket = ?", [bucket]);
    if ((row?.count ?? 0) > ENROLLMENT_RULES.dailyLimitPerClient) throw new AppError(429, "rate_limited", "Too many enrollment records today. Try again tomorrow.");
  }

  private checkTime(at: string, now: Date): void {
    const t = Date.parse(at);
    if (t > now.getTime() + ENROLLMENT_RULES.maxFutureSkewMinutes * 60_000) throw new AppError(422, "record_in_future", "The record is dated in the future. Check the clock of the signing machine.");
    if (t < now.getTime() - ENROLLMENT_RULES.maxAgeDays * 86_400_000) throw new AppError(422, "record_too_old", `Records older than ${ENROLLMENT_RULES.maxAgeDays} days are refused. Sign a fresh record.`);
  }

  private checkEndpoint(url: string | null): void {
    if (url !== null && this.strictEndpoints && !url.startsWith("https://")) throw new AppError(422, "https_required", "This network accepts only https endpoints.");
  }

  private async currentEpoch() {
    const gov = replayGovernance(this.config.genesis, await this.transitions());
    return { gov, current: gov.epochs[gov.epochs.length - 1]! };
  }

  /** Accepts any of the three self-signed enrollment record types. */
  async submit(signed: unknown, clientIdentifier: string): Promise<EnrollmentResult> {
    const now = this.clock.now();
    const v = verifyEnrollment(signed, this.config.genesis.network_id);
    if (!v.ok) throw new AppError(422, "invalid_enrollment_record", "The record is malformed, for another network, or its signature does not verify", v.issues);
    await this.rateLimit(clientIdentifier, now);
    const r = v.record;
    if (r.type === "witness_candidacy") return this.candidacy(signed as SignedRecord<WitnessCandidacy>, v.key_id, now);
    if (r.type === "guardian_announcement") return this.announcement(signed as SignedRecord<GuardianAnnouncement>, v.key_id, now);
    return this.receipt(signed as SignedRecord<AvailabilityReceipt>, v.key_id, now);
  }

  private async candidacy(signed: SignedRecord<WitnessCandidacy>, keyId: string, now: Date): Promise<EnrollmentResult> {
    const r = signed.record;
    this.checkTime(r.created_at, now);
    this.checkEndpoint(r.endpoint);
    const { gov, current } = await this.currentEpoch();
    if (r.public_key === current.config.publisher_key || gov.epochs.some((e) => e.config.publisher_key === r.public_key)) {
      throw new AppError(422, "key_role_conflict", "A publisher key cannot be a Witness key. Generate a separate Witness key.");
    }
    const existing = await this.db.first<{ created_at: string }>("SELECT created_at FROM witness_candidacies WHERE key_id = ?", [keyId]);
    if (existing && existing.created_at >= r.created_at) throw new AppError(409, "stale_record", "A newer or identical candidacy for this key is already recorded.");
    await this.db.run(
      `INSERT INTO witness_candidacies (key_id, public_key, endpoint, status, signed_json, created_at, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(key_id) DO UPDATE SET endpoint = excluded.endpoint, status = excluded.status, signed_json = excluded.signed_json, created_at = excluded.created_at, received_at = excluded.received_at`,
      [keyId, r.public_key, r.endpoint, r.status, JSON.stringify(signed), r.created_at, iso(now)],
    );
    const authorized = current.config.witness_keys.includes(r.public_key);
    return {
      type: r.type,
      key_id: keyId,
      status: r.status === "withdrawn" ? "withdrawn" : authorized ? "authorized" : "published_for_review",
      next:
        r.status === "withdrawn"
          ? "The candidacy is marked withdrawn. If the key is authorized, it stays authorized until a governance transition removes it."
          : authorized
            ? "This key is an authorized Witness in the current epoch. The publisher will send proposals to the endpoint."
            : "Published for review. Run your node, keep it reachable, publish your key_id in the channels you listed, and wait for the current Witnesses to propose a governance transition that adds your key.",
    };
  }

  private async announcement(signed: SignedRecord<GuardianAnnouncement>, keyId: string, now: Date): Promise<EnrollmentResult> {
    const r = signed.record;
    this.checkTime(r.created_at, now);
    this.checkEndpoint(r.endpoint);
    const existing = await this.db.first<{ announced_at: string | null }>("SELECT announced_at FROM guardian_registry WHERE guardian_key_id = ?", [keyId]);
    if (existing?.announced_at && existing.announced_at >= r.created_at) throw new AppError(409, "stale_record", "A newer or identical announcement for this key is already recorded.");
    await this.db.run(
      `INSERT INTO guardian_registry (guardian_key_id, public_key, label, endpoint, kind, region, registered_at, status, announcement_json, announced_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(guardian_key_id) DO UPDATE SET label = excluded.label, endpoint = excluded.endpoint, kind = excluded.kind, region = excluded.region, status = excluded.status, announcement_json = excluded.announcement_json, announced_at = excluded.announced_at`,
      [keyId, r.public_key, r.label, r.status === "withdrawn" ? null : r.endpoint, r.kind, r.region, iso(now), r.status, JSON.stringify(signed), r.created_at],
    );
    return {
      type: r.type,
      key_id: keyId,
      status: r.status,
      next: r.status === "withdrawn" ? "The Guardian is no longer listed." : "Listed as a self-reported Guardian. Send signed availability receipts after each verified sync to be counted as verified.",
    };
  }

  /** The block hash this node holds at a height (the genesis hash at height 0), or null if it does not hold it yet. */
  private async hashAt(height: number, genesisHash: string): Promise<string | null> {
    if (height === 0) return genesisHash;
    const row = await this.db.first<{ block_hash: string }>("SELECT block_hash FROM block_index WHERE height = ?", [height]);
    return row?.block_hash ?? null;
  }

  private async receipt(signed: SignedRecord<AvailabilityReceipt>, keyId: string, now: Date): Promise<EnrollmentResult> {
    const r = signed.record;
    this.checkTime(r.checked_at, now);
    const row = await this.db.first<{ status: string; last_receipt_at: string | null }>("SELECT status, last_receipt_at FROM guardian_registry WHERE guardian_key_id = ?", [keyId]);
    if (!row || row.status !== "active") throw new AppError(409, "guardian_not_announced", "Announce the Guardian with a guardian_announcement record before sending receipts.");
    if (row.last_receipt_at && row.last_receipt_at >= r.checked_at) throw new AppError(409, "stale_record", "A newer or identical receipt is already recorded.");
    const { gov } = await this.currentEpoch();
    const ours = await this.hashAt(r.head_height, gov.genesis_hash);
    const consistent = ours === null ? null : ours === r.head_hash;
    await this.db.run(
      `UPDATE guardian_registry SET last_receipt_at = ?, receipt_json = ?, receipt_consistent = ?, receipt_complete = ?,
         last_verified_height = CASE WHEN ? = 1 THEN ? ELSE last_verified_height END,
         last_verified_hash = CASE WHEN ? = 1 THEN ? ELSE last_verified_hash END
       WHERE guardian_key_id = ?`,
      [r.checked_at, JSON.stringify(signed), consistent === null ? null : consistent ? 1 : 0, r.complete ? 1 : 0, consistent ? 1 : 0, r.head_height, consistent ? 1 : 0, r.head_hash, keyId],
    );
    return {
      type: r.type,
      key_id: keyId,
      status: "recorded",
      consistent,
      next:
        consistent === false
          ? "The receipt names a block that contradicts this node's history at that height. Check your pinned genesis hash and peers; the receipt is kept as evidence."
          : consistent === null
            ? "This node does not hold that height yet; the receipt could not be compared."
            : "The receipt matches this node's history.",
    };
  }

  /** Public list of Witness candidacies with their authorization state in the current epoch. */
  async candidacies() {
    const { current } = await this.currentEpoch();
    const rows = await this.db.all<{ key_id: string; signed_json: string; received_at: string }>("SELECT key_id, signed_json, received_at FROM witness_candidacies ORDER BY created_at DESC LIMIT 500");
    return rows.map((row) => {
      const signed = JSON.parse(row.signed_json) as SignedRecord<WitnessCandidacy>;
      return { key_id: row.key_id, authorized_in_current_epoch: current.config.witness_keys.includes(signed.record.public_key), received_at: row.received_at, candidacy: signed };
    });
  }

  /** Public list of announced Guardians. Self-reported, with the result of comparing their last receipt. */
  async guardians() {
    return this.db.all(
      `SELECT guardian_key_id, kind, endpoint, label, region, announced_at, last_receipt_at, last_verified_height, receipt_consistent, receipt_complete
       FROM guardian_registry WHERE status = 'active' ORDER BY COALESCE(last_receipt_at, announced_at) DESC LIMIT 500`,
    );
  }

  /** Transport addresses of authorized Witnesses that published a candidacy (used by the publication coordinator). */
  async witnessEndpoints(): Promise<WitnessEndpoint[]> {
    const { current } = await this.currentEpoch();
    const keys = new Set(current.config.witness_keys.map(keyIdOf));
    const rows = await this.db.all<{ key_id: string; endpoint: string }>("SELECT key_id, endpoint FROM witness_candidacies WHERE status = 'active'");
    return rows
      .filter((r) => keys.has(r.key_id) && (!this.strictEndpoints || r.endpoint.startsWith("https://")))
      .map((r) => ({ name: `witness:${r.key_id.slice(0, 16)}`, url: r.endpoint.replace(/\/$/, ""), client: new HttpWitnessClient(r.endpoint.replace(/\/$/, ""), this.fetchFn) }));
  }

  /** Machine-readable invitation used by `humanity join` and the /join page. */
  async invitation() {
    const { gov, current } = await this.currentEpoch();
    const candidacies = await this.db.all<{ key_id: string; status: string }>("SELECT key_id, status FROM witness_candidacies");
    const authorized = new Set(current.config.witness_keys.map(keyIdOf));
    const enrolled = candidacies.filter((c) => c.status === "active" && authorized.has(c.key_id)).length;
    const guardians = await this.db.first<{ n: number; verified: number }>("SELECT COUNT(*) AS n, SUM(receipt_consistent = 1) AS verified FROM guardian_registry WHERE status = 'active'");
    return {
      type: "participation_invitation",
      network_id: this.config.genesis.network_id,
      genesis_hash: gov.genesis_hash,
      genesis_hash_warning: "Do not trust this value because this server sent it. Compare it with the genesis hash published through channels independent of this server before you pin it.",
      environment: this.config.environment,
      generated_at: formatTimestamp(this.clock.now()),
      current_epoch: {
        epoch: current.config.epoch,
        publisher_key_id: keyIdOf(current.config.publisher_key),
        witness_key_ids: [...authorized],
        witness_quorum: current.config.witness_quorum,
        witnesses_with_public_candidacy: enrolled,
      },
      enrollment_endpoint: "/v1/enrollment/records",
      witness: {
        what: "An independent operator that verifies every proposed block, stores it, and signs it. Joining requires a governance transition approved by the current Witness quorum.",
        candidacies: candidacies.filter((c) => c.status === "active").length,
        command: `humanity join witness --network <this URL> --genesis-hash ${gov.genesis_hash} --dir ./humanity-witness --endpoint https://<your host> --jurisdiction <CC> --provider <hosting provider> --organization-type <type>`,
        guide: "docs/participants/WITNESS_GUIDE.md",
      },
      guardian: {
        what: "Anyone may keep a verified copy of the archive. No permission is needed. Announcing a Guardian is optional.",
        announced: guardians?.n ?? 0,
        with_consistent_receipts: guardians?.verified ?? 0,
        command: `humanity join guardian --network <this URL> --genesis-hash ${gov.genesis_hash} --dir ./humanity-guardian`,
        guide: "docs/participants/GUARDIAN_GUIDE.md",
      },
    };
  }
}
