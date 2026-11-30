/**
 * Humanity HTTP API (Specification Section 16). Platform-neutral: the same app runs on Cloudflare Workers and Node.js.
 */

import {
  AppError,
  type AdminAuth,
  type AnchoringService,
  type EnrollmentService,
  type NodeConfig,
  type PublicationCoordinator,
  type ReadService,
  type ReviewService,
  type SubmissionService,
  type WitnessService,
} from "@humanity/core";
import type { SqlDatabase } from "@humanity/database";
import {

  isSha256Hex,
  parseStrictJson,
  verifyCollectionManifest,
  verifyPartnerAuthorization,
  verifySuppressionRetraction,
  verifyKeyCompromiseNotice,
  verifySuppressionNotice,
  replayGovernance,
  computeTransitionHash,
  type CollectionManifest,
  type PartnerAuthorization,
  type SuppressionRetraction,
  type KeyCompromiseNotice,
  type GovernanceTransitionCertificate,
  type SignedRecord,
  type SuppressionNotice,
} from "@humanity/protocol";
import { archiveKeys, getJson, jsonBytes, type ObjectStore } from "@humanity/storage";
import { Hono, type Context } from "hono";

export interface BotCheck {
  /** Returns true when the token proves a human-operated browser session (e.g. Cloudflare Turnstile). */
  verify(token: string | null, clientIdentifier: string): Promise<boolean>;
}

/** Cloudflare Turnstile server-side verification. */
export class TurnstileBotCheck implements BotCheck {
  constructor(
    private readonly secret: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}
  async verify(token: string | null, clientIdentifier: string): Promise<boolean> {
    if (!token) return false;
    const form = new FormData();
    form.append("secret", this.secret);
    form.append("response", token);
    form.append("remoteip", clientIdentifier);
    try {
      const res = await this.fetchFn("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
      return res.ok && Boolean(((await res.json()) as { success?: boolean }).success);
    } catch {
      return false; // fail closed
    }
  }
}

/** Accepts everything. Refused in production by createApp. */
export class DisabledBotCheck implements BotCheck {
  async verify(): Promise<boolean> {
    return true;
  }
}

export interface ServerDeps {
  config: NodeConfig;
  db: SqlDatabase;
  store: ObjectStore;
  submissions: SubmissionService;
  review: ReviewService;
  read: ReadService;
  adminAuth: AdminAuth;
  botCheck: BotCheck;
  transitions: () => Promise<GovernanceTransitionCertificate[]>;
  coordinator?: PublicationCoordinator | null;
  anchoring?: AnchoringService | null;
  /** Participant enrollment (Section 49). */
  enrollment?: EnrollmentService | null;
  /** Present when this process is a Witness. */
  witness?: WitnessService | null;
  allowedOrigins: string[];
  /** Extracts a transient client identifier (e.g. CF-Connecting-IP). Never stored. */
  clientIdentifier: (c: Context) => string;
  publicationPaused?: () => Promise<boolean>;
}

const MAX_BODY = 64 * 1024;

async function readJson(c: Context, max = MAX_BODY): Promise<{ text: string; value: unknown }> {
  const length = Number(c.req.header("content-length") ?? "0");
  if (length > max) throw new AppError(413, "too_large", "Request body too large");
  const text = await c.req.text();
  if (text.length > max) throw new AppError(413, "too_large", "Request body too large");
  try {
    return { text, value: parseStrictJson(text) };
  } catch (error) {
    throw new AppError(400, "invalid_json", (error as Error).message);
  }
}

function intParam(v: string | undefined): number | undefined {
  if (v === undefined || v === "") return undefined;
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new AppError(400, "bad_parameter", "Expected an integer");
  return n;
}

export function createApp(d: ServerDeps): Hono {
  if (d.config.environment === "production" && d.botCheck instanceof DisabledBotCheck) {
    throw new Error("Bot protection must be enabled in production");
  }
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, err.status as 400);
    // Never echo internal errors or user content into responses or logs.
    console.error(JSON.stringify({ level: "error", message: (err as Error).message?.slice(0, 500) }));
    return c.json({ error: { code: "internal_error", message: "Internal error" } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));

  app.use("*", async (c, next) => {
    const origin = c.req.header("origin");
    if (origin && (d.allowedOrigins.includes("*") || d.allowedOrigins.includes(origin))) {
      c.header("access-control-allow-origin", d.allowedOrigins.includes("*") ? "*" : origin);
      c.header("vary", "origin");
      c.header("access-control-allow-headers", "content-type, authorization, x-turnstile-token, idempotency-key");
      c.header("access-control-allow-methods", "GET, POST, OPTIONS");
    }
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    await next();
    c.header("x-content-type-options", "nosniff");
    c.header("referrer-policy", "no-referrer");
    if (!c.res.headers.get("cache-control")) c.header("cache-control", c.req.method === "GET" ? "public, max-age=30" : "no-store");
  });

  // ---- Submissions -------------------------------------------------------------------------------------------
  app.post("/v1/submissions", async (c) => {
    const client = d.clientIdentifier(c);
    if (!(await d.botCheck.verify(c.req.header("x-turnstile-token") ?? null, client))) throw new AppError(403, "bot_check_failed", "Please complete the human verification");
    const { value } = await readJson(c);
    const req = value as { payload?: unknown; author_signature?: unknown; consents?: unknown; seal_key?: unknown };
    const result = await d.submissions.submit(
      { payload: req.payload as never, author_signature: (req.author_signature as string | null) ?? null, consents: req.consents as never, seal_key: (req.seal_key as string | null) ?? null },
      { clientIdentifier: client },
    );
    c.header("cache-control", "no-store");
    return c.json(result, 201);
  });

  const secretOf = (c: Context) => (c.req.header("authorization") ?? "").replace(/^Receipt\s+/i, "");
  app.get("/v1/submissions/:id", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await d.submissions.status(c.req.param("id"), secretOf(c)));
  });
  app.post("/v1/submissions/:id/withdraw", async (c) => c.json(await d.submissions.withdraw(c.req.param("id"), secretOf(c))));
  app.post("/v1/submissions/:id/appeal", async (c) => c.json(await d.submissions.appeal(c.req.param("id"), secretOf(c))));

  // ---- Public archive ----------------------------------------------------------------------------------------
  app.get("/v1/messages", async (c) => {
    const q = c.req.query();
    return c.json(
      await d.read.listMessages({
        q: q.q,
        language: q.language,
        country: q.country,
        category: q.category,
        created_year: intParam(q.created_year),
        recipient_year: intParam(q.recipient_year),
        identity: q.identity === "anonymous" || q.identity === "named" ? q.identity : undefined,
        block: intParam(q.block),
        cursor: q.cursor,
        limit: intParam(q.limit),
        order: q.order === "asc" ? "asc" : "desc",
      }),
    );
  });
  app.get("/v1/messages/random", async (c) => {
    c.header("cache-control", "no-store");
    return c.json({ message: await d.read.randomMessage() });
  });
  app.get("/v1/messages/:id", async (c) => c.json(await d.read.message(c.req.param("id"))));
  app.get("/v1/messages/:id/proof", async (c) => c.json(await d.read.proof(c.req.param("id"))));
  app.get("/v1/messages/:id/certificate", async (c) => {
    c.header("content-disposition", `attachment; filename="humanity-certificate-${c.req.param("id").slice(0, 16)}.json"`);
    return c.json(await d.read.certificate(c.req.param("id")));
  });
  app.get("/v1/lineage/:tag", async (c) => {
    const tag = c.req.param("tag");
    if (!isSha256Hex(tag)) throw new AppError(400, "bad_tag", "Invalid lineage tag");
    return c.json(await d.read.listMessages({ lineage_tag: tag, order: "asc", limit: 100, cursor: c.req.query("cursor") }));
  });
  app.get("/v1/authors/:keyId/messages", async (c) => {
    const id = c.req.param("keyId");
    if (!isSha256Hex(id)) throw new AppError(400, "bad_key", "Invalid author key identifier");
    return c.json(await d.read.listMessages({ author_key_id: id, order: "asc", limit: 100, cursor: c.req.query("cursor") }));
  });

  app.get("/v1/blocks", async (c) => c.json(await d.read.blocks(intParam(c.req.query("cursor")), intParam(c.req.query("limit")))));
  app.get("/v1/blocks/by-hash/:hash", async (c) => {
    const b = await d.read.blockByHash(c.req.param("hash"));
    return c.json({ header: b.header, certificate: b.certificate, block_hash: b.hash });
  });
  app.get("/v1/blocks/by-hash/:hash/body", async (c) => {
    c.header("cache-control", "public, max-age=31536000, immutable");
    return c.json((await d.read.blockByHash(c.req.param("hash"))).body);
  });
  app.get("/v1/blocks/by-hash/:hash/certificate", async (c) => c.json((await d.read.blockByHash(c.req.param("hash"))).certificate));
  app.get("/v1/blocks/:height", async (c) => c.json(await d.read.block(intParam(c.req.param("height"))!)));

  app.get("/v1/network/genesis", async (c) => {
    c.header("cache-control", "public, max-age=31536000, immutable");
    return c.json(d.config.genesis);
  });
  app.get("/v1/network/head", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await d.read.head());
  });
  app.get("/v1/network/status", async (c) => {
    const coordinator = d.coordinator ? await d.coordinator.status() : null;
    const paused = d.publicationPaused ? await d.publicationPaused() : false;
    return c.json(await d.read.networkStatus({ publication: coordinator, publication_paused: paused }));
  });
  app.get("/v1/network/peers", async (c) => c.json(await d.db.all("SELECT guardian_key_id, label, endpoint, kind, region, last_receipt_at, last_verified_height FROM guardian_registry WHERE endpoint IS NOT NULL ORDER BY last_receipt_at DESC LIMIT 200")));
  app.get("/v1/governance/epochs", async (c) => c.json(await d.transitions()));
  app.get("/v1/governance/state", async (c) => c.json(replayGovernance(d.config.genesis, await d.transitions())));
  app.get("/v1/governance/moderation-policies", async (c) => {
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    return c.json(gov.epochs.map((e) => ({ epoch: e.config.epoch, policies: e.config.moderation_policies })));
  });
  app.get("/v1/anchors", async (c) => c.json(d.anchoring ? await d.anchoring.list() : []));
  app.get("/v1/anchors/:date/commitment", async (c) => {
    const v = await getJson(d.store, archiveKeys.anchorCommitment(c.req.param("date")));
    if (!v) throw new AppError(404, "not_found", "No anchor commitment for this date");
    return c.json(v);
  });
  app.get("/v1/anchors/:date/proof.ots", async (c) => {
    const row = await d.db.first<{ ots_proof: Uint8Array | null }>("SELECT ots_proof FROM anchors WHERE date = ?", [c.req.param("date")]);
    if (!row?.ots_proof) throw new AppError(404, "not_found", "No proof for this date");
    return c.body(new Uint8Array(row.ots_proof), 200, { "content-type": "application/octet-stream" });
  });
  app.get("/v1/suppressions", async (c) => c.json((await d.db.all<{ signed_json: string }>("SELECT signed_json FROM suppression_notices ORDER BY issued_at")).map((r) => JSON.parse(r.signed_json))));
  app.get("/v1/collections", async (c) => c.json(await d.db.all("SELECT collection_id, title, created_at FROM collections ORDER BY created_at")));
  app.get("/v1/collections/:id", async (c) => {
    const r = await d.db.first<{ signed_json: string }>("SELECT signed_json FROM collections WHERE collection_id = ?", [c.req.param("id")]);
    if (!r) throw new AppError(404, "not_found", "Collection not found");
    return c.json(JSON.parse(r.signed_json));
  });
  app.get("/v1/deposits", async (c) => c.json(await d.db.all("SELECT institution, snapshot_hash, identifier, deposited_at, verified_at, status FROM deposits ORDER BY deposited_at DESC")));
  app.get("/v1/archives/latest", async (c) => c.json(await d.db.first("SELECT snapshot_hash, head_height, head_hash, manifest_json, created_at FROM archive_snapshots ORDER BY head_height DESC LIMIT 1")));

  app.post("/v1/reports", async (c) => {
    const { value } = await readJson(c, 8 * 1024);
    const r = value as { message_id?: string; reason_code?: string; details?: string };
    if (!isSha256Hex(r.message_id) || typeof r.reason_code !== "string" || !/^[a-z_]{2,40}$/.test(r.reason_code)) throw new AppError(400, "invalid_report", "message_id and reason_code are required");
    await d.db.run("INSERT INTO content_reports (message_id, reason_code, details, state, created_at) VALUES (?, ?, ?, 'open', ?)", [
      r.message_id,
      r.reason_code,
      typeof r.details === "string" ? r.details.slice(0, 2000) : null,
      new Date().toISOString(),
    ]);
    return c.json({ ok: true }, 202);
  });

  // ---- Participant enrollment (Section 49) --------------------------------------------------------------------
  if (d.enrollment) {
    const e = d.enrollment;
    app.get("/v1/enrollment/invitation", async (c) => {
      c.header("cache-control", "no-store");
      return c.json(await e.invitation());
    });
    app.get("/v1/enrollment/witness-candidacies", async (c) => c.json(await e.candidacies()));
    app.get("/v1/enrollment/guardians", async (c) => c.json(await e.guardians()));
    app.post("/v1/enrollment/records", async (c) => {
      const { value } = await readJson(c, 16 * 1024);
      c.header("cache-control", "no-store");
      return c.json(await e.submit(value, d.clientIdentifier(c)), 201);
    });
  }

  // ---- Witness -----------------------------------------------------------------------------------------------
  if (d.witness) {
    const w = d.witness;
    app.get("/v1/witness/status", async (c) => {
      c.header("cache-control", "no-store");
      return c.json(await w.status());
    });
    app.post("/v1/witness/proposals", async (c) => c.json(await w.propose((await readJson(c, 64 * 1024 * 1024)).value as never)));
    app.post("/v1/witness/certificates", async (c) => {
      await w.deliverCertificate((await readJson(c)).value as never);
      return c.json({ ok: true });
    });
    app.get("/v1/witness/decisions/:epoch/:height", async (c) => {
      const row = await d.db.first("SELECT epoch, height, block_hash, signature_json, decided_at FROM witness_decisions WHERE epoch = ? AND height = ?", [intParam(c.req.param("epoch"))!, intParam(c.req.param("height"))!]);
      if (!row) throw new AppError(404, "not_found", "No decision");
      return c.json(row);
    });
  }

  // ---- Administration (signed requests) ----------------------------------------------------------------------
  const admin = async (c: Context, role: "reviewer" | "operator_admin") => {
    const body = c.req.method === "GET" ? "" : await c.req.text();
    const keyId = await d.adminAuth.authenticate(c.req.header("authorization"), c.req.method, new URL(c.req.url).pathname, body, role);
    c.header("cache-control", "no-store");
    return { keyId, body };
  };
  app.get("/v1/admin/moderation/queue", async (c) => {
    await admin(c, "reviewer");
    return c.json(await d.review.queue(intParam(c.req.query("limit")) ?? 50, c.req.query("language")));
  });
  app.post("/v1/admin/moderation/decisions", async (c) => {
    const { keyId, body } = await admin(c, "reviewer");
    const r = parseStrictJson(body) as { receipt_id: string; decision: "approve" | "reject"; reason_code?: string; note?: string };
    if (r.decision !== "approve" && r.decision !== "reject") throw new AppError(400, "bad_decision", "decision must be approve or reject");
    await d.review.decide(keyId, r.receipt_id, r.decision, r.reason_code ?? null, r.note ?? null);
    await d.adminAuth.audit(keyId, `moderation:${r.decision}`, r.receipt_id);
    return c.json({ ok: true });
  });
  app.get("/v1/admin/reports", async (c) => {
    await admin(c, "reviewer");
    return c.json(await d.db.all("SELECT id, message_id, reason_code, details, state, created_at FROM content_reports WHERE state = 'open' ORDER BY created_at LIMIT 100"));
  });
  app.get("/v1/admin/transparency", async (c) => {
    await admin(c, "reviewer");
    return c.json(await d.review.transparency(c.req.query("since") ?? "1970-01-01T00:00:00Z"));
  });
  app.post("/v1/admin/publication/tick", async (c) => {
    await admin(c, "operator_admin");
    if (!d.coordinator) throw new AppError(404, "not_publisher", "This node does not publish");
    return c.json(await d.coordinator.drain());
  });
  app.post("/v1/admin/publication/pause", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const { paused } = parseStrictJson(body) as { paused: boolean };
    await d.db.run("INSERT INTO operational_configuration (key, value, updated_at) VALUES ('publication_paused', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [
      paused ? "true" : "false",
      new Date().toISOString(),
    ]);
    await d.adminAuth.audit(keyId, paused ? "publication:pause" : "publication:resume", null);
    return c.json({ paused });
  });
  app.post("/v1/admin/suppressions", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const signed = parseStrictJson(body) as unknown as SignedRecord<SuppressionNotice>;
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    const epoch = gov.epochs.find((e) => e.config.epoch === signed.record?.epoch);
    if (!epoch || !verifySuppressionNotice(signed, epoch.config.suppression_signer_keys, epoch.config.suppression_threshold)) {
      throw new AppError(422, "invalid_notice", "Suppression notice is not validly signed by authorized signers");
    }
    await d.store.putImmutable(archiveKeys.suppression(signed.record.notice_id), jsonBytes(signed));
    await d.db.batch([
      { sql: "INSERT OR IGNORE INTO suppression_notices (notice_id, message_id, scope, reason_code, signed_json, issued_at) VALUES (?, ?, ?, ?, ?, ?)", params: [signed.record.notice_id, signed.record.message_id, signed.record.scope, signed.record.reason_code, JSON.stringify(signed), signed.record.issued_at] },
      { sql: "UPDATE published_messages SET suppressed_scope = ? WHERE message_id = ?", params: [signed.record.scope, signed.record.message_id] },
    ]);
    await d.adminAuth.audit(keyId, "suppression:apply", signed.record.notice_id);
    return c.json({ ok: true });
  });
  app.post("/v1/admin/suppressions/retractions", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const signed = parseStrictJson(body) as unknown as SignedRecord<SuppressionRetraction>;
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    const epoch = gov.epochs.find((e) => e.config.epoch === signed.record?.epoch);
    if (!epoch || !verifySuppressionRetraction(signed, epoch.config.suppression_signer_keys, epoch.config.suppression_threshold)) {
      throw new AppError(422, "invalid_retraction", "Retraction is not validly signed by authorized signers");
    }
    const notice = await d.db.first<{ message_id: string }>("SELECT message_id FROM suppression_notices WHERE notice_id = ?", [signed.record.notice_id]);
    if (!notice) throw new AppError(404, "unknown_notice", "No such suppression notice");
    await d.store.putImmutable(`suppressions/retractions/${signed.record.notice_id}.json`, jsonBytes(signed));
    await d.db.batch([
      { sql: "INSERT OR IGNORE INTO suppression_retractions (notice_id, signed_json, issued_at) VALUES (?, ?, ?)", params: [signed.record.notice_id, JSON.stringify(signed), signed.record.issued_at] },
      { sql: "DELETE FROM suppression_notices WHERE notice_id = ?", params: [signed.record.notice_id] },
      { sql: "UPDATE published_messages SET suppressed_scope = (SELECT scope FROM suppression_notices WHERE message_id = ? LIMIT 1) WHERE message_id = ?", params: [notice.message_id, notice.message_id] },
    ]);
    await d.adminAuth.audit(keyId, "suppression:retract", signed.record.notice_id);
    return c.json({ ok: true });
  });
  // Imports a governance transition certificate that the current Witness quorum signed (Section 13). The operator
  // only relays it: the certificate is verified against the full governance history, so the operator cannot forge one.
  app.post("/v1/admin/governance/transitions", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const cert = parseStrictJson(body) as unknown as GovernanceTransitionCertificate;
    const existing = await d.transitions();
    try {
      replayGovernance(d.config.genesis, [...existing, cert]);
    } catch (error) {
      throw new AppError(422, "invalid_transition", (error as Error).message);
    }
    const hash = computeTransitionHash(cert.transition);
    await d.db.run("INSERT INTO governance_transitions (to_epoch, transition_hash, certificate_json, created_at) VALUES (?, ?, ?, ?)", [cert.transition.to_epoch, hash, JSON.stringify(cert), new Date().toISOString()]);
    await d.store.putImmutable(`governance/${cert.transition.to_epoch}/transition.json`, jsonBytes(cert));
    await d.adminAuth.audit(keyId, "governance:import", hash);
    return c.json({ ok: true, transition_hash: hash, epoch: cert.transition.to_epoch });
  });

  app.post("/v1/admin/key-compromise", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const signed = parseStrictJson(body) as unknown as SignedRecord<KeyCompromiseNotice>;
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    const current = gov.epochs[gov.epochs.length - 1]!;
    if (signed.record?.network_id !== d.config.genesis.network_id || !verifyKeyCompromiseNotice(signed, current.config.witness_keys, current.config.witness_quorum)) {
      throw new AppError(422, "invalid_notice", "Key compromise notice needs the Witness quorum of the current epoch");
    }
    await d.store.putImmutable(`governance/compromises/${signed.record.key_id}.json`, jsonBytes(signed));
    await d.db.run("INSERT OR IGNORE INTO key_compromise_notices (key_id, role, compromised_since, signed_json, issued_at) VALUES (?, ?, ?, ?, ?)", [
      signed.record.key_id,
      signed.record.role,
      signed.record.compromised_since,
      JSON.stringify(signed),
      signed.record.issued_at,
    ]);
    await d.adminAuth.audit(keyId, "key:compromised", signed.record.key_id);
    return c.json({ ok: true });
  });
  app.get("/v1/governance/key-compromises", async (c) => c.json((await d.db.all<{ signed_json: string }>("SELECT signed_json FROM key_compromise_notices ORDER BY issued_at")).map((r) => JSON.parse(r.signed_json))));

  // ---- Partner-assisted submission (Section 42.3) ------------------------------------------------------------
  app.post("/v1/partner/submissions", async (c) => {
    const body = await c.req.text();
    if (body.length > MAX_BODY) throw new AppError(413, "too_large", "Request body too large");
    const partner = await d.adminAuth.authenticatePartner(c.req.header("authorization"), "POST", "/v1/partner/submissions", body);
    const req = parseStrictJson(body) as { payload?: unknown; author_signature?: unknown; consents?: unknown; seal_key?: unknown };
    const result = await d.submissions.submit(
      { payload: req.payload as never, author_signature: (req.author_signature as string | null) ?? null, consents: req.consents as never, seal_key: (req.seal_key as string | null) ?? null },
      { clientIdentifier: `partner:${partner.keyId}`, partnerKeyId: partner.keyId, partnerDailyLimit: partner.dailyLimit },
    );
    c.header("cache-control", "no-store");
    return c.json(result, 201);
  });
  app.post("/v1/admin/partners", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const signed = parseStrictJson(body) as unknown as SignedRecord<PartnerAuthorization>;
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    const current = gov.epochs[gov.epochs.length - 1]!;
    if (signed.record?.network_id !== d.config.genesis.network_id || !verifyPartnerAuthorization(signed, current.config.partner_approver_keys, new Date())) {
      throw new AppError(422, "invalid_partner_authorization", "Partner authorization is not valid now or not signed by an authorized approver");
    }
    const partnerKeyId = await d.adminAuth.addPartner(signed.record, JSON.stringify(signed));
    await d.adminAuth.audit(keyId, "partner:authorize", partnerKeyId);
    return c.json({ ok: true, partner_key_id: partnerKeyId });
  });

  app.post("/v1/admin/collections", async (c) => {
    const { keyId, body } = await admin(c, "operator_admin");
    const signed = parseStrictJson(body) as unknown as SignedRecord<CollectionManifest>;
    const gov = replayGovernance(d.config.genesis, await d.transitions());
    const current = gov.epochs[gov.epochs.length - 1]!;
    if (!verifyCollectionManifest(signed, current.config.curator_keys)) throw new AppError(422, "invalid_collection", "Collection manifest is not signed by an authorized curator");
    await d.store.putImmutable(archiveKeys.collection(signed.record.collection_id), jsonBytes(signed));
    await d.db.run("INSERT OR IGNORE INTO collections (collection_id, title, signed_json, created_at) VALUES (?, ?, ?, ?)", [signed.record.collection_id, signed.record.title, JSON.stringify(signed), signed.record.created_at]);
    await d.adminAuth.audit(keyId, "collection:add", signed.record.collection_id);
    return c.json({ ok: true });
  });

  return app;
}

export interface MirrorDeps {
  config: NodeConfig;
  read: ReadService;
  transitions: () => Promise<GovernanceTransitionCertificate[]>;
  label: string;
}

/**
 * Read-only mirror API served by Guardians (Section 12.1: "Serve archive data over HTTPS").
 * Exposes the same public read paths as the official API, so mirrors can stand in for it.
 */
export function createMirrorApp(d: MirrorDeps): Hono {
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message } }, err.status as 400);
    return c.json({ error: { code: "internal_error", message: "Internal error" } }, 500);
  });
  app.use("*", async (c, next) => {
    await next();
    c.header("access-control-allow-origin", "*");
    c.header("x-humanity-mirror", d.label);
  });
  app.get("/v1/network/genesis", (c) => c.json(d.config.genesis));
  app.get("/v1/governance/epochs", async (c) => c.json(await d.transitions()));
  app.get("/v1/network/head", async (c) => c.json(await d.read.head()));
  app.get("/v1/network/status", async (c) => c.json(await d.read.networkStatus({ mirror: d.label })));
  app.get("/v1/blocks", async (c) => c.json(await d.read.blocks(intParam(c.req.query("cursor")), intParam(c.req.query("limit")))));
  app.get("/v1/blocks/:height", async (c) => c.json(await d.read.block(intParam(c.req.param("height"))!)));
  app.get("/v1/blocks/by-hash/:hash/body", async (c) => c.json((await d.read.blockByHash(c.req.param("hash"))).body));
  app.get("/v1/blocks/by-hash/:hash/certificate", async (c) => c.json((await d.read.blockByHash(c.req.param("hash"))).certificate));
  app.get("/v1/messages", async (c) => c.json(await d.read.listMessages({ q: c.req.query("q"), language: c.req.query("language"), cursor: c.req.query("cursor"), limit: intParam(c.req.query("limit")) })));
  app.get("/v1/messages/:id", async (c) => c.json(await d.read.message(c.req.param("id"))));
  app.get("/v1/messages/:id/certificate", async (c) => c.json(await d.read.certificate(c.req.param("id"))));
  app.get("/v1/lineage/:tag", async (c) => c.json(await d.read.listMessages({ lineage_tag: c.req.param("tag"), order: "asc", limit: 100 })));
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found on this mirror" } }, 404));
  return app;
}
export * from "./relay.js";
