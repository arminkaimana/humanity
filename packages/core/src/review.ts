/** Human moderation queue and administrative request authentication (Sections 14.3, 19, 37). */

import type { SqlDatabase } from "@humanity/database";
import { ed25519 } from "@noble/curves/ed25519.js";
import { canonicalBytes, fromBase64url, isPublicKey, keyIdOf, sha256, toBase64url, toHex, utf8 } from "@humanity/protocol";
import type { NodeConfig } from "./config.js";
import type { SubmissionService } from "./submissions.js";
import { AppError, iso, type Clock } from "./util.js";

export type AdminRole = "reviewer" | "operator_admin";

/**
 * Administrative requests are signed with the administrator's Ed25519 key (an "equivalent strong authentication"
 * to passkeys under Section 19). Operational separator, deliberately outside the archival protocol registry.
 */
export const ADMIN_SEPARATOR = "HMP-OPS:ADMIN_REQUEST:1";

export interface AdminAuthHeader {
  keyId: string;
  timestamp: number;
  nonce: string;
  signature: string;
}

export function adminSigningBytes(method: string, path: string, timestamp: number, nonce: string, body: string): Uint8Array {
  const payload = canonicalBytes({ method: method.toUpperCase(), path, timestamp, nonce, body_sha256: toHex(sha256(utf8(body))) });
  const sep = utf8(ADMIN_SEPARATOR);
  const out = new Uint8Array(sep.length + 1 + payload.length);
  out.set(sep);
  out.set(payload, sep.length + 1);
  return out;
}

export function parseAdminHeader(value: string | null | undefined): AdminAuthHeader | null {
  if (!value?.startsWith("HMP-Admin ")) return null;
  const parts = Object.fromEntries(value.slice(10).split(",").map((p) => p.trim().split("=") as [string, string]));
  const timestamp = Number(parts.ts);
  if (!parts.key_id || !parts.nonce || !parts.sig || !Number.isSafeInteger(timestamp)) return null;
  return { keyId: parts.key_id, timestamp, nonce: parts.nonce, signature: parts.sig };
}

export class AdminAuth {
  constructor(
    private readonly db: SqlDatabase,
    private readonly clock: Clock,
  ) {}

  async addUser(publicKey: string, label: string, role: AdminRole): Promise<string> {
    if (!isPublicKey(publicKey)) throw new AppError(400, "invalid_key", "Invalid public key");
    const keyId = keyIdOf(publicKey);
    await this.db.run(
      "INSERT INTO administrative_users (key_id, public_key, label, role, active, created_at) VALUES (?, ?, ?, ?, 1, ?) ON CONFLICT(key_id) DO UPDATE SET role = excluded.role, active = 1",
      [keyId, publicKey, label, role, iso(this.clock.now())],
    );
    return keyId;
  }

  /** Verifies a signed administrative request. Rejects stale timestamps and replayed nonces. */
  async authenticate(header: string | null | undefined, method: string, path: string, body: string, required: AdminRole): Promise<string> {
    const h = parseAdminHeader(header);
    if (!h) throw new AppError(401, "unauthenticated", "Signed administrative request required");
    const now = this.clock.now().getTime();
    if (Math.abs(now - h.timestamp * 1000) > 120_000) throw new AppError(401, "stale_request", "Request timestamp outside the allowed window");
    if (!/^[0-9a-f]{32}$/.test(h.nonce)) throw new AppError(401, "bad_nonce", "Invalid nonce");
    const user = await this.db.first<{ public_key: string; role: AdminRole; active: number }>("SELECT public_key, role, active FROM administrative_users WHERE key_id = ?", [h.keyId]);
    if (!user || user.active !== 1) throw new AppError(403, "forbidden", "Unknown or inactive administrator");
    const data = adminSigningBytes(method, path, h.timestamp, h.nonce, body);
    if (!verifyRaw(user.public_key, h.signature, data)) throw new AppError(401, "bad_signature", "Invalid request signature");
    if (required === "operator_admin" && user.role !== "operator_admin") throw new AppError(403, "forbidden", "Operator administrator role required");
    const inserted = await this.db.run("INSERT OR IGNORE INTO request_nonces (nonce, expires_at) VALUES (?, ?)", [h.nonce, iso(new Date(now + 300_000))]);
    if (inserted.changes === 0) throw new AppError(401, "replayed", "Nonce already used");
    return h.keyId;
  }

  async audit(keyId: string, action: string, target: string | null): Promise<void> {
    await this.db.run("INSERT INTO administrative_audit_log (key_id, action, target, created_at) VALUES (?, ?, ?, ?)", [keyId, action, target, iso(this.clock.now())]);
  }
}

function verifyRaw(publicKey: string, signature: string, data: Uint8Array): boolean {
  try {
    return ed25519.verify(fromBase64url(signature, 64), data, fromBase64url(publicKey, 32), { zip215: false });
  } catch {
    return false;
  }
}

/** Client helper for CLI and admin UI: builds the Authorization header for a signed administrative request. */
export function signAdminRequest(secretKey: string, publicKey: string, method: string, path: string, body: string, timestamp: number, nonce: string): string {
  const sig = toBase64url(ed25519.sign(adminSigningBytes(method, path, timestamp, nonce, body), fromBase64url(secretKey, 32)));
  return `HMP-Admin key_id=${keyIdOf(publicKey)}, ts=${timestamp}, nonce=${nonce}, sig=${sig}`;
}

export interface QueueItem {
  receipt_id: string;
  message_id: string;
  state: string;
  risk: string | null;
  risk_reasons: string[];
  appeal: boolean;
  created_at: string;
  payload: unknown;
}

export class ReviewService {
  constructor(
    private readonly db: SqlDatabase,
    private readonly config: NodeConfig,
    private readonly clock: Clock,
    private readonly submissions: SubmissionService,
  ) {}

  async queue(limit = 50, language?: string): Promise<QueueItem[]> {
    const rows = await this.db.all<Record<string, unknown>>(
      `SELECT receipt_id, message_id, state, risk, risk_reasons, appeal_state, created_at, payload_json FROM submissions
       WHERE state IN ('MODERATION_PENDING','QUARANTINED','DELAYED') ${language ? "AND language = ?" : ""}
       ORDER BY CASE state WHEN 'QUARANTINED' THEN 0 WHEN 'MODERATION_PENDING' THEN 1 ELSE 2 END, created_at LIMIT ?`,
      language ? [language, limit] : [limit],
    );
    return rows.map((r) => ({
      receipt_id: String(r.receipt_id),
      message_id: String(r.message_id),
      state: String(r.state),
      risk: (r.risk as string) ?? null,
      risk_reasons: JSON.parse(String(r.risk_reasons ?? "[]")),
      appeal: r.appeal_state === "appealed",
      created_at: String(r.created_at),
      payload: JSON.parse(String(r.payload_json)),
    }));
  }

  /**
   * Records a human decision. Approval signs a moderation attestation and opens the withdrawal window.
   * A second approval of an appealed rejection should come from a different reviewer (Section 37.5).
   */
  async decide(reviewerKeyId: string, receiptId: string, decision: "approve" | "reject", reasonCode: string | null, note: string | null): Promise<void> {
    const row = await this.db.first<{ message_id: string; state: string; appeal_state: string | null }>("SELECT message_id, state, appeal_state FROM submissions WHERE receipt_id = ?", [receiptId]);
    if (!row || !["MODERATION_PENDING", "QUARANTINED", "DELAYED"].includes(row.state)) throw new AppError(409, "not_reviewable", "Submission is not awaiting review");
    if (decision === "reject" && !reasonCode) throw new AppError(400, "reason_required", "A public reason code is required for rejection");
    if (row.appeal_state === "appealed") {
      const prior = await this.db.first("SELECT 1 AS x FROM moderation_decisions WHERE receipt_id = ? AND reviewer_key_id = ? LIMIT 1", [receiptId, reviewerKeyId]);
      if (prior) throw new AppError(409, "same_reviewer", "An appeal must be decided by a different reviewer");
    }
    const now = this.clock.now();
    const nowIso = iso(now);
    if (decision === "approve") {
      const attestation = this.submissions.attest(row.message_id, "automated_and_human", now);
      const windowEnds = iso(new Date(now.getTime() + this.config.publication.withdrawalWindowHours * 3600_000));
      const [changed] = await this.db.batch([
        {
          sql: `UPDATE submissions SET state = 'WITHDRAWAL_WINDOW', moderation_json = ?, review_type = 'automated_and_human', withdrawal_ends_at = ?, approved_at = ?, updated_at = ?
                WHERE receipt_id = ? AND state IN ('MODERATION_PENDING','QUARANTINED','DELAYED')`,
          params: [JSON.stringify(attestation), windowEnds, nowIso, nowIso, receiptId],
        },
        { sql: "INSERT INTO moderation_decisions (receipt_id, reviewer_key_id, decision, reason_code, note, stage, created_at) VALUES (?, ?, 'approve', NULL, ?, 'human', ?)", params: [receiptId, reviewerKeyId, note, nowIso] },
      ]);
      if (changed === 0) throw new AppError(409, "conflict", "Submission changed during review");
    } else {
      await this.db.batch([
        {
          sql: "UPDATE submissions SET state = 'REJECTED', rejection_reason = ?, appeal_state = CASE WHEN appeal_state = 'appealed' THEN 'decided' ELSE appeal_state END, updated_at = ? WHERE receipt_id = ?",
          params: [reasonCode, nowIso, receiptId],
        },
        { sql: "INSERT INTO moderation_decisions (receipt_id, reviewer_key_id, decision, reason_code, note, stage, created_at) VALUES (?, ?, 'reject', ?, ?, 'human', ?)", params: [receiptId, reviewerKeyId, reasonCode, note, nowIso] },
      ]);
    }
  }

  /** Aggregate counts for transparency reports (no content, no reviewer identities). */
  async transparency(since: string): Promise<Record<string, number>> {
    const rows = await this.db.all<{ decision: string; stage: string; n: number }>(
      "SELECT decision, stage, COUNT(*) AS n FROM moderation_decisions WHERE created_at >= ? GROUP BY decision, stage",
      [since],
    );
    return Object.fromEntries(rows.map((r) => [`${r.stage}:${r.decision}`, r.n]));
  }
}
