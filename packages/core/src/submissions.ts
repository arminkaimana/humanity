/**
 * Submission intake, private receipts, withdrawal and appeals (Specification Sections 5.4, 5.5, 14, 36.1, 37.5).
 */

import type { SqlDatabase } from "@humanity/database";
import {
  NEAR_DUPLICATE_DISTANCE,
  classifierInputFromPayload,
  contentFingerprint,
  hammingDistance,
  moderate,
  moderateLegalOnly,
  simhash,
  type ModerationClassifier,
} from "@humanity/moderation";
import {
  canonicalBytes,
  computeMessageId,
  fromBase64url,
  openSealed,
  signModerationAttestation,
  validateMessagePayload,
  verifyAuthorAttestation,
  type KeyPair,
  type MessagePayload,
  type ModerationAttestation,
  type SealedPlaintext,
} from "@humanity/protocol";
import type { NodeConfig } from "./config.js";
import { AppError, day, hashSecret, hmacHex, iso, randomId, randomSecret, safeEqualHex, type Clock } from "./util.js";

export const CONSENT_KEYS = [
  "public",
  "permanent_copies",
  "may_be_impossible_to_delete",
  "operator_may_lose_control",
  "no_unauthorized_personal_information",
  "indefinite_access",
  "has_right_to_publish",
  "meets_minimum_age",
] as const;

export type Consents = Record<(typeof CONSENT_KEYS)[number], boolean>;

export interface SubmissionRequest {
  payload: MessagePayload;
  author_signature: string | null;
  consents: Consents;
  /**
   * Sealed messages only (Section 47.4): the per-message seal key, base64url. It lets this node check the text once
   * before publication. It is never stored, logged or archived, and it reveals no other message of the family.
   */
  seal_key?: string | null;
}

export interface SubmissionContext {
  /** Raw client address or other transient identifier. Used only to derive a daily-rotating HMAC; never stored. */
  clientIdentifier: string;
  /** Set when submitted by an authorized partner (Section 42.3). */
  partnerKeyId?: string | null;
  partnerDailyLimit?: number;
}

export type PublicState =
  | "received"
  | "under_review"
  | "withdrawal_window"
  | "awaiting_archival_checkpoint"
  | "published"
  | "rejected"
  | "withdrawn"
  | "expired"
  | "temporarily_delayed";

export interface ReceiptStatus {
  receipt_id: string;
  state: PublicState;
  message_id: string;
  withdrawal_ends_at: string | null;
  rejection_reason: string | null;
  can_withdraw: boolean;
  can_appeal: boolean;
  block_height: number | null;
  note: string;
}

const PUBLIC_STATE: Record<string, PublicState> = {
  RECEIVED: "received",
  VALIDATED: "received",
  MODERATION_PENDING: "under_review",
  QUARANTINED: "under_review",
  APPROVED: "withdrawal_window",
  WITHDRAWAL_WINDOW: "withdrawal_window",
  BLOCK_ASSIGNED: "awaiting_archival_checkpoint",
  BLOCK_PREPARED: "awaiting_archival_checkpoint",
  WITNESS_CERTIFIED: "awaiting_archival_checkpoint",
  ARCHIVE_REPLICATED: "awaiting_archival_checkpoint",
  PUBLISHED: "published",
  REJECTED: "rejected",
  WITHDRAWN: "withdrawn",
  EXPIRED: "expired",
  DELAYED: "temporarily_delayed",
};

interface SubmissionRow {
  receipt_id: string;
  receipt_secret_hash: string;
  message_id: string;
  payload_json: string;
  state: string;
  rejection_reason: string | null;
  withdrawal_ends_at: string | null;
  block_height: number | null;
  appeal_state: string | null;
  updated_at: string;
}

export class SubmissionService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly config: NodeConfig,
    private readonly clock: Clock,
    private readonly moderator: KeyPair | null,
    private readonly classifier: ModerationClassifier | null,
  ) {}

  private abuseBucket(clientIdentifier: string, now: Date): string {
    return `client:${hmacHex(`${this.config.abuse.abuseSecret}:${day(now)}`, clientIdentifier)}`;
  }

  private async bump(bucket: string, limit: number, now: Date): Promise<boolean> {
    const expires = iso(new Date(now.getTime() + this.config.retention.rateLimitHours * 3600_000));
    await this.db.run(
      `INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?)
       ON CONFLICT(bucket) DO UPDATE SET count = count + 1`,
      [bucket, expires],
    );
    const row = await this.db.first<{ count: number }>("SELECT count FROM rate_limits WHERE bucket = ?", [bucket]);
    return (row?.count ?? 0) <= limit;
  }

  async submit(req: SubmissionRequest, ctx: SubmissionContext): Promise<{ receipt_id: string; receipt_secret: string; status: ReceiptStatus }> {
    const now = this.clock.now();
    const { payload } = req;

    for (const key of CONSENT_KEYS) {
      if (req.consents?.[key] !== true) throw new AppError(400, "consent_required", `Explicit consent is required: ${key}`);
    }
    const v = validateMessagePayload(payload);
    if (!v.ok) throw new AppError(400, "invalid_payload", "The message does not meet the protocol rules", v.issues);
    if (payload.network_id !== this.config.genesis.network_id) throw new AppError(400, "wrong_network", "Message is for another network");
    if (payload.consent_version !== this.config.consentVersion) throw new AppError(400, "consent_version", `Current consent version is ${this.config.consentVersion}`);
    if (payload.moderation_policy_version !== this.config.moderation.policy.version) {
      throw new AppError(400, "policy_version", `Current moderation policy version is ${this.config.moderation.policy.version}`);
    }
    if (payload.author.authorship === "transcribed" && !ctx.partnerKeyId) throw new AppError(400, "transcribed_requires_partner", "Transcribed messages are accepted only from authorized partners");
    if ((payload.assisted_by?.partner_key_id ?? null) !== (ctx.partnerKeyId ?? null)) {
      throw new AppError(400, "assisted_by_mismatch", "assisted_by must name the submitting partner, and only partner submissions may set it");
    }
    const skew = Math.abs(Date.parse(payload.created_at) - now.getTime()) / 1000;
    if (skew > this.config.abuse.maxClockSkewSeconds) throw new AppError(400, "clock_skew", "created_at must be the current time");
    const messageId = computeMessageId(payload);
    let sealedPlaintext: SealedPlaintext | null = null;
    if (payload.sealed) {
      if (typeof req.seal_key !== "string") throw new AppError(400, "seal_key_required", "Sealed messages must be submitted with their per-message seal key");
      try {
        sealedPlaintext = openSealed(fromBase64url(req.seal_key, 32), payload.sealed);
      } catch {
        throw new AppError(400, "seal_key_mismatch", "The seal key does not open this message, or the sealed text does not meet the protocol rules");
      }
    } else if (req.seal_key !== undefined && req.seal_key !== null) {
      throw new AppError(400, "seal_key_unexpected", "A seal key was given for a public message");
    }
    if (payload.author_key) {
      if (!req.author_signature || !verifyAuthorAttestation(payload.author_key.public_key, messageId, req.author_signature)) {
        throw new AppError(400, "author_signature", "Invalid author signature");
      }
    } else if (req.author_signature) {
      throw new AppError(400, "author_signature", "Author signature given without an author key");
    }

    const partnerLimitBucket = ctx.partnerKeyId ? `partner:${ctx.partnerKeyId}:${day(now)}` : null;
    if (partnerLimitBucket && !(await this.bump(partnerLimitBucket, ctx.partnerDailyLimit ?? 0, now))) {
      throw new AppError(429, "partner_limit", "This partner's daily submission limit has been reached");
    }
    if (!partnerLimitBucket && !(await this.bump(this.abuseBucket(ctx.clientIdentifier, now), this.config.abuse.perClientDailySubmissions, now))) {
      throw new AppError(429, "rate_limited", "Too many submissions today from this connection. Please try again tomorrow.");
    }
    if (!(await this.bump(`global:${day(now)}`, this.config.abuse.globalDailySubmissions, now))) {
      throw new AppError(429, "global_quota", "Today's submission capacity has been reached. Please try again tomorrow.");
    }

    const existing = await this.db.first("SELECT receipt_id FROM submissions WHERE message_id = ?", [messageId]);
    if (existing) throw new AppError(409, "duplicate", "This exact message was already submitted");

    // Sealed text never leaves this request: duplicate detection for sealed messages uses only the ciphertext.
    const fingerprintSource = payload.sealed ? payload.sealed.ciphertext : payload.content!;
    const fingerprint = contentFingerprint(fingerprintSource);
    const sim = simhash(fingerprintSource);
    const exact = (await this.db.first("SELECT 1 AS x FROM submissions WHERE content_fingerprint = ? AND state != 'WITHDRAWN' LIMIT 1", [fingerprint])) !== null;
    let near = false;
    if (!payload.sealed) {
      const since = iso(new Date(now.getTime() - 30 * 86400_000));
      const recent = await this.db.all<{ content_simhash: string }>(
        "SELECT content_simhash FROM submissions WHERE created_at >= ? AND language = ? ORDER BY created_at DESC LIMIT 5000",
        [since, payload.language],
      );
      near = recent.some((r) => hammingDistance(r.content_simhash, sim) <= NEAR_DUPLICATE_DISTANCE);
    }
    const input = classifierInputFromPayload(payload, sealedPlaintext);

    let state: string;
    let moderation: ModerationAttestation | null = null;
    let windowEnds: string | null = null;
    let storePayload = true;
    let outcome: string;
    let reasons: string[];
    let risk: string;
    let reviewType: string;
    let classifierError: string | null;
    const approve = () => {
      state = "WITHDRAWAL_WINDOW";
      moderation = this.attest(messageId, "automated", now);
      windowEnds = iso(new Date(now.getTime() + this.config.publication.withdrawalWindowHours * 3600_000));
    };

    if (this.config.moderation.mode === "legal_only") {
      if (!this.moderator) throw new AppError(503, "no_moderation_key", "This node cannot accept messages right now");
      const d = await moderateLegalOnly(input, { exact, near: false }, { classifier: this.classifier, sealed: payload.sealed !== null });
      outcome = d.outcome;
      reasons = d.reasons;
      classifierError = d.classifier?.error ?? null;
      reviewType = "automated";
      if (d.outcome === "unavailable") {
        throw new AppError(503, "moderation_unavailable", "The automated legal check is unavailable, so nothing was accepted. Please try again later.");
      }
      if (d.outcome === "family_only") {
        // Nothing is stored. The author may resubmit the same text as a sealed family message.
        throw new AppError(422, "family_only", "This text may contain sensitive content, so it cannot be published openly. It can be kept as a sealed family message that only holders of your family key can read.", { reasons: d.reasons });
      }
      if (d.outcome === "reject") {
        state = "REJECTED";
        risk = "high";
        storePayload = false; // refused content is not retained (Section 48.3)
      } else {
        risk = "low";
        approve();
      }
    } else {
      const decision = await moderate(input, { exact, near }, {
        classifier: this.classifier,
        allowAutoApprove: this.config.moderation.allowAutoApprove && this.moderator !== null,
        requireClassifierForAutoApprove: this.config.moderation.requireClassifierForAutoApprove,
      });
      outcome = decision.outcome;
      reasons = decision.reasons;
      risk = decision.risk;
      reviewType = decision.reviewType;
      classifierError = decision.classifier?.error ?? null;
      switch (decision.outcome) {
        case "auto_approve":
          approve();
          break;
        case "human_review": {
          const queued = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM submissions WHERE state IN ('MODERATION_PENDING','QUARANTINED')");
          state = (queued?.n ?? 0) >= this.config.abuse.humanQueueCapacity ? "DELAYED" : "MODERATION_PENDING";
          break;
        }
        case "quarantine":
          state = "QUARANTINED";
          break;
        default:
          state = "REJECTED";
      }
    }
    const finalState = state!;
    const attestation = moderation as ModerationAttestation | null;

    const receiptId = randomId(16);
    const secret = randomSecret();
    const nowIso = iso(now);
    await this.db.batch([
      {
        sql: `INSERT INTO submissions (receipt_id, receipt_secret_hash, message_id, payload_json, author_signature, content_fingerprint, content_simhash,
                language, state, risk, risk_reasons, review_type, moderation_json, rejection_reason, partner_key_id, withdrawal_ends_at, created_at, updated_at, approved_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          receiptId,
          hashSecret(secret),
          messageId,
          storePayload ? new TextDecoder().decode(canonicalBytes(payload)) : "{}",
          storePayload ? req.author_signature : null,
          fingerprint,
          sim,
          payload.language,
          finalState,
          risk,
          JSON.stringify(reasons),
          reviewType,
          attestation ? JSON.stringify(attestation) : null,
          finalState === "REJECTED" ? reasons[0] ?? "spam" : null,
          ctx.partnerKeyId ?? null,
          windowEnds,
          nowIso,
          nowIso,
          attestation ? nowIso : null,
        ],
      },
      {
        sql: "INSERT INTO moderation_decisions (receipt_id, reviewer_key_id, decision, reason_code, note, stage, created_at) VALUES (?, NULL, ?, ?, ?, 'automated', ?)",
        params: [receiptId, outcome, reasons.join(",") || null, classifierError ? `classifier error: ${classifierError}` : null, nowIso],
      },
    ]);
    return { receipt_id: receiptId, receipt_secret: secret, status: await this.statusUnchecked(receiptId) };
  }

  /** Signs a moderation attestation with this node's moderation operator key. */
  attest(messageId: string, reviewType: "automated" | "human" | "automated_and_human", now: Date): ModerationAttestation {
    if (!this.moderator) throw new AppError(503, "no_moderation_key", "This node has no moderation operator key");
    return signModerationAttestation(this.moderator.secretKey, messageId, {
      operator_key_id: this.moderator.keyId,
      policy_version: this.config.moderation.policy.version,
      policy_digest: this.config.moderation.policy.digest,
      review_type: reviewType,
      decided_on: day(now),
    });
  }

  private async load(receiptId: string, secret: string): Promise<SubmissionRow> {
    if (!/^[0-9a-f]{32}$/.test(receiptId)) throw new AppError(404, "not_found", "Receipt not found");
    const row = await this.db.first<SubmissionRow>("SELECT * FROM submissions WHERE receipt_id = ?", [receiptId]);
    if (!row || !safeEqualHex(row.receipt_secret_hash, hashSecret(secret ?? ""))) throw new AppError(404, "not_found", "Receipt not found");
    return row;
  }

  private toStatus(row: SubmissionRow): ReceiptStatus {
    const state = PUBLIC_STATE[row.state] ?? "received";
    const now = this.clock.now().getTime();
    const canWithdraw = ["RECEIVED", "VALIDATED", "MODERATION_PENDING", "QUARANTINED", "APPROVED", "WITHDRAWAL_WINDOW", "DELAYED"].includes(row.state);
    const appealDeadline = Date.parse(row.updated_at) + this.config.moderation.appealWindowDays * 86400_000;
    const canAppeal = this.config.moderation.mode !== "legal_only" && row.state === "REJECTED" && row.appeal_state === null && row.rejection_reason !== "duplicate" && now <= appealDeadline;
    const notes: Record<PublicState, string> = {
      received: "Your message was received.",
      under_review: "A human reviewer will look at your message before anything is archived.",
      withdrawal_window: "Your message was approved. You can still withdraw it until the window closes; after that it will be archived permanently.",
      awaiting_archival_checkpoint: "Your message is being included in an archival block and certified by independent Witnesses.",
      published: "Your message is published. Independent copies now exist and it may be impossible to delete.",
      rejected:
        this.config.moderation.mode === "legal_only"
          ? "Your message was not accepted: the automated legal check found content that is prohibited by law. The text was not kept."
          : "Your message was not accepted under the published moderation policy.",
      withdrawn: "You withdrew this message. It was never sent to permanent archival infrastructure.",
      expired: "This submission expired before publication.",
      temporarily_delayed: "Review capacity is currently full. Your message is waiting and will be reviewed as capacity allows.",
    };
    return {
      receipt_id: row.receipt_id,
      state,
      message_id: row.message_id,
      withdrawal_ends_at: row.withdrawal_ends_at,
      rejection_reason: row.rejection_reason,
      can_withdraw: canWithdraw,
      can_appeal: canAppeal,
      block_height: row.block_height,
      note: notes[state],
    };
  }

  private async statusUnchecked(receiptId: string): Promise<ReceiptStatus> {
    const row = await this.db.first<SubmissionRow>("SELECT * FROM submissions WHERE receipt_id = ?", [receiptId]);
    if (!row) throw new AppError(404, "not_found", "Receipt not found");
    return this.toStatus(row);
  }

  async status(receiptId: string, secret: string): Promise<ReceiptStatus> {
    return this.toStatus(await this.load(receiptId, secret));
  }

  /** Withdraws a submission that has not yet been assigned to a block. Content is erased from the operational database. */
  async withdraw(receiptId: string, secret: string): Promise<ReceiptStatus> {
    await this.load(receiptId, secret);
    const now = iso(this.clock.now());
    const r = await this.db.run(
      `UPDATE submissions SET state = 'WITHDRAWN', payload_json = '{}', moderation_json = NULL, author_signature = NULL, updated_at = ?
       WHERE receipt_id = ? AND state IN ('RECEIVED','VALIDATED','MODERATION_PENDING','QUARANTINED','APPROVED','WITHDRAWAL_WINDOW','DELAYED')`,
      [now, receiptId],
    );
    if (r.changes === 0) throw new AppError(409, "too_late", "This message can no longer be withdrawn because archival has started");
    return this.statusUnchecked(receiptId);
  }

  async appeal(receiptId: string, secret: string): Promise<ReceiptStatus> {
    const row = await this.load(receiptId, secret);
    if (!this.toStatus(row).can_appeal) throw new AppError(409, "appeal_not_allowed", "This decision cannot be appealed");
    const now = iso(this.clock.now());
    await this.db.run("UPDATE submissions SET state = 'MODERATION_PENDING', appeal_state = 'appealed', updated_at = ? WHERE receipt_id = ? AND state = 'REJECTED'", [now, receiptId]);
    return this.statusUnchecked(receiptId);
  }

  /** Applies retention rules (Section 20). */
  async applyRetention(): Promise<{ deleted: number }> {
    const now = this.clock.now().getTime();
    const rejectedBefore = iso(new Date(now - this.config.retention.rejectedDays * 86400_000));
    const incompleteBefore = iso(new Date(now - this.config.retention.incompleteDays * 86400_000));
    const nowIso = iso(new Date(now));
    const res = await this.db.batch([
      { sql: "DELETE FROM moderation_decisions WHERE receipt_id IN (SELECT receipt_id FROM submissions WHERE state IN ('REJECTED','WITHDRAWN','EXPIRED') AND updated_at < ?)", params: [rejectedBefore] },
      { sql: "DELETE FROM submissions WHERE state IN ('REJECTED','WITHDRAWN','EXPIRED') AND updated_at < ?", params: [rejectedBefore] },
      { sql: "UPDATE submissions SET state = 'EXPIRED', payload_json = '{}', updated_at = ? WHERE state IN ('RECEIVED','VALIDATED','DELAYED') AND created_at < ?", params: [nowIso, incompleteBefore] },
      { sql: "DELETE FROM rate_limits WHERE expires_at < ?", params: [nowIso] },
      { sql: "DELETE FROM request_nonces WHERE expires_at < ?", params: [nowIso] },
    ]);
    return { deleted: (res[1] ?? 0) + (res[2] ?? 0) };
  }
}
