import { describe, expect, it } from "vitest";
import { AdminAuth, ReadService } from "@humanity/core";
import { CONSENT_KEYS, SEP, prepareSubmission, signAdminRequest, signRecord, testing, toHex, randomBytes, type PartnerAuthorization } from "@humanity/sdk";
import { DisabledBotCheck, createApp, type BotCheck } from "../src/index.js";
import { createNode, draft } from "../../core/test/helpers.js";

const consents = Object.fromEntries(CONSENT_KEYS.map((k) => [k, true]));

async function setup(bot: BotCheck = new DisabledBotCheck()) {
  const node = await createNode();
  const adminAuth = new AdminAuth(node.db, node.clock);
  const app = createApp({
    config: node.config,
    db: node.db,
    store: node.store,
    submissions: node.submissions,
    review: node.review,
    read: new ReadService(node.db, node.store, node.config, async () => node.transitions),
    adminAuth,
    botCheck: bot,
    transitions: async () => node.transitions,
    coordinator: node.coordinator,
    allowedOrigins: ["https://humanity.example"],
    clientIdentifier: (c) => c.req.header("x-test-ip") ?? "203.0.113.1",
  });
  const call = (path: string, init: RequestInit = {}) => app.request(path, init);
  return { node, app, adminAuth, call };
}

describe("HTTP API", () => {
  it("accepts a submission, serves a private receipt, and publishes through the admin tick", async () => {
    const { node, adminAuth, call } = await setup();
    const p = await prepareSubmission(draft(node));
    const res = await call("/v1/submissions", { method: "POST", body: JSON.stringify({ payload: p.payload, author_signature: null, consents }), headers: { "content-type": "application/json", origin: "https://humanity.example" } });
    expect(res.status).toBe(201);
    expect(res.headers.get("access-control-allow-origin")).toBe("https://humanity.example");
    expect(res.headers.get("cache-control")).toBe("no-store");
    const body = (await res.json()) as { receipt_id: string; receipt_secret: string };
    expect((await call(`/v1/submissions/${body.receipt_id}`)).status).toBe(404);
    const status = await call(`/v1/submissions/${body.receipt_id}`, { headers: { authorization: `Receipt ${body.receipt_secret}` } });
    expect(((await status.json()) as { state: string }).state).toBe("withdrawal_window");

    const admin = testing.testKey("api-admin");
    await adminAuth.addUser(admin.publicKey, "test admin", "operator_admin");
    node.clock.advance(80 * 3600_000);
    const ts = Math.floor(node.clock.now().getTime() / 1000);
    const nonce = toHex(randomBytes(16));
    const auth = signAdminRequest(admin.secretKey, admin.publicKey, "POST", "/v1/admin/publication/tick", "", ts, nonce);
    const tick = await call("/v1/admin/publication/tick", { method: "POST", headers: { authorization: auth } });
    expect(tick.status).toBe(200);
    expect(((await tick.json()) as { action: string }[]).map((s) => s.action)).toContain("published");
    // Replay of the same signed request is refused.
    expect((await call("/v1/admin/publication/tick", { method: "POST", headers: { authorization: auth } })).status).toBe(401);

    const list = (await (await call("/v1/messages")).json()) as { items: { message_id: string }[] };
    expect(list.items[0]!.message_id).toBe(p.messageId);
    const cert = await call(`/v1/messages/${p.messageId}/certificate`);
    expect(cert.status).toBe(200);
    expect((await call("/v1/network/status")).status).toBe(200);
    expect(((await (await call("/v1/network/head")).json()) as { height: number }).height).toBe(1);
  });

  it("rejects unsigned or tampered admin requests, bad JSON, and failed bot checks", async () => {
    const { node, adminAuth, call } = await setup({ verify: async (t) => t === "ok" });
    expect((await call("/v1/admin/moderation/queue")).status).toBe(401);
    const reviewer = testing.testKey("api-reviewer");
    await adminAuth.addUser(reviewer.publicKey, "reviewer", "reviewer");
    const ts = Math.floor(node.clock.now().getTime() / 1000);
    const forged = signAdminRequest(reviewer.secretKey, reviewer.publicKey, "GET", "/v1/admin/other", "", ts, toHex(randomBytes(16)));
    expect((await call("/v1/admin/moderation/queue", { headers: { authorization: forged } })).status).toBe(401);
    const good = signAdminRequest(reviewer.secretKey, reviewer.publicKey, "GET", "/v1/admin/moderation/queue", "", ts, toHex(randomBytes(16)));
    expect((await call("/v1/admin/moderation/queue", { headers: { authorization: good } })).status).toBe(200);
    const tick = signAdminRequest(reviewer.secretKey, reviewer.publicKey, "POST", "/v1/admin/publication/tick", "", ts, toHex(randomBytes(16)));
    expect((await call("/v1/admin/publication/tick", { method: "POST", headers: { authorization: tick } })).status).toBe(403);

    const p = await prepareSubmission(draft(node));
    const body = JSON.stringify({ payload: p.payload, author_signature: null, consents });
    expect((await call("/v1/submissions", { method: "POST", body })).status).toBe(403);
    expect((await call("/v1/submissions", { method: "POST", body: '{"a":1,"a":2}', headers: { "x-turnstile-token": "ok" } })).status).toBe(400);
    expect((await call("/v1/submissions", { method: "POST", body, headers: { "x-turnstile-token": "ok" } })).status).toBe(201);
    expect((await call("/v1/submissions", { method: "POST", body: "x".repeat(70_000), headers: { "x-turnstile-token": "ok" } })).status).toBe(413);
  });

  it("refuses to start in production without bot protection", async () => {
    const { node, adminAuth } = await setup();
    expect(() =>
      createApp({
        config: { ...node.config, environment: "production" },
        db: node.db,
        store: node.store,
        submissions: node.submissions,
        review: node.review,
        read: node.read,
        adminAuth,
        botCheck: new DisabledBotCheck(),
        transitions: async () => [],
        allowedOrigins: [],
        clientIdentifier: () => "x",
      }),
    ).toThrow(/Bot protection/);
  });

  it("accepts transcribed messages only from authorized partners, within their daily limit", async () => {
    const { node, adminAuth, call } = await setup();
    const admin = testing.testKey("partner-admin");
    await adminAuth.addUser(admin.publicKey, "admin", "operator_admin");
    const partner = testing.testKey("library-partner");
    const record: PartnerAuthorization = {
      protocol: "HMP",
      version: 1,
      type: "partner_authorization",
      network_id: node.net.networkId,
      partner_name: "Example Public Library",
      partner_key: partner.publicKey,
      valid_from: "2026-01-01T00:00:00Z",
      valid_until: "2030-01-01T00:00:00Z",
      daily_limit: 1,
    };
    const ts = () => Math.floor(node.clock.now().getTime() / 1000);
    const forged = { record, signatures: [signRecord(SEP.PARTNER, record, admin.secretKey, admin.publicKey)] };
    const badBody = JSON.stringify(forged);
    expect((await call("/v1/admin/partners", { method: "POST", body: badBody, headers: { authorization: signAdminRequest(admin.secretKey, admin.publicKey, "POST", "/v1/admin/partners", badBody, ts(), toHex(randomBytes(16))) } })).status).toBe(422);
    const signed = JSON.stringify({ record, signatures: [signRecord(SEP.PARTNER, record, node.net.partnerApprover.secretKey, node.net.partnerApprover.publicKey)] });
    expect((await call("/v1/admin/partners", { method: "POST", body: signed, headers: { authorization: signAdminRequest(admin.secretKey, admin.publicKey, "POST", "/v1/admin/partners", signed, ts(), toHex(randomBytes(16))) } })).status).toBe(200);

    const transcribed = async () => {
      const p = await prepareSubmission(draft(node, { authorship: "transcribed", assistedByPartnerKeyId: partner.keyId }));
      return JSON.stringify({ payload: p.payload, author_signature: null, consents });
    };
    const b1 = await transcribed();
    // The public endpoint refuses transcribed messages.
    expect((await call("/v1/submissions", { method: "POST", body: b1 })).status).toBe(400);
    const partnerCall = (body: string) => call("/v1/partner/submissions", { method: "POST", body, headers: { authorization: signAdminRequest(partner.secretKey, partner.publicKey, "POST", "/v1/partner/submissions", body, ts(), toHex(randomBytes(16))) } });
    expect((await partnerCall(b1)).status).toBe(201);
    expect((await partnerCall(await transcribed())).status).toBe(429);
  });
});
