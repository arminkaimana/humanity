import { describe, expect, it } from "vitest";
import { FailingClassifier } from "@humanity/moderation";
import {
  buildMessagePayload,
  deriveSealKey,
  generateNonce,
  lineageField,
  newFamilySecret,
  openSealed,
  sealWithKey,
  sealedPlaintextBytes,
  toBase64url,
  verifyMessageCertificate,
  type MessageDraft,
} from "@humanity/protocol";
import { SubmissionService, verifyStoredArchive } from "../src/index.js";
import { CONSENTS, createNode, draft, type TestNode } from "./helpers.js";

const HOUR = 3600_000;

async function legalOnlyNode() {
  const node = await createNode();
  node.config.moderation.mode = "legal_only";
  return node;
}

async function sealedSubmission(node: TestNode, d: MessageDraft, secret = newFamilySecret()) {
  const nonce = generateNonce();
  const key = deriveSealKey(secret, node.net.networkId, nonce);
  const sealed = sealWithKey(key, sealedPlaintextBytes(d.content, d.contextNote ?? null));
  const lineage = await lineageField(secret, node.net.networkId, null);
  const payload = buildMessagePayload({ ...d, nonce, sealed, lineage });
  return { payload, key, secret };
}

function submitPayload(node: TestNode, payload: ReturnType<typeof buildMessagePayload>, sealKey: string | null = null, client = "198.51.100.7") {
  return node.submissions.submit({ payload, author_signature: null, consents: CONSENTS, seal_key: sealKey }, { clientIdentifier: client });
}

describe("legal-only moderation (Section 48)", () => {
  it("publishes ordinary messages without human review", async () => {
    const node = await legalOnlyNode();
    const r = await submitPayload(node, buildMessagePayload(draft(node, { content: "Buy now! Visit https://example.org — spam is not refused under policy 2.0, only illegal content." })));
    expect(r.status.state).toBe("withdrawal_window");
  });

  it("refuses sensitive public text without storing it, and accepts the same text sealed", async () => {
    const node = await legalOnlyNode();
    const d = draft(node, { content: "TEST-SENSITIVE: private details about my neighbour that only my family should ever read." });
    await expect(submitPayload(node, buildMessagePayload(d))).rejects.toMatchObject({ status: 422, code: "family_only" });
    expect((await node.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM submissions"))!.n).toBe(0);

    const { payload, key } = await sealedSubmission(node, d);
    const r = await submitPayload(node, payload, toBase64url(key));
    expect(r.status.state).toBe("withdrawal_window");
    const row = await node.db.first<{ payload_json: string }>("SELECT payload_json FROM submissions WHERE receipt_id = ?", [r.receipt_id]);
    expect(row!.payload_json).not.toContain("neighbour"); // only ciphertext is stored
  });

  it("refuses illegal content, sealed or not, and does not retain it", async () => {
    const node = await legalOnlyNode();
    const d = draft(node, { content: "TEST-ILLEGAL content that the classifier marks as prohibited by law everywhere." });
    const pub = await submitPayload(node, buildMessagePayload(d));
    expect(pub.status).toMatchObject({ state: "rejected", rejection_reason: "illegal_other", can_appeal: false });
    const { payload, key } = await sealedSubmission(node, { ...d, content: d.content + " Sealed copy." });
    const sealed = await submitPayload(node, payload, toBase64url(key), "198.51.100.8");
    expect(sealed.status.state).toBe("rejected");
    const rows = await node.db.all<{ payload_json: string }>("SELECT payload_json FROM submissions");
    expect(rows.every((x) => x.payload_json === "{}")).toBe(true);
  });

  it("fails closed when the classifier is missing or failing", async () => {
    const node = await legalOnlyNode();
    const none = new SubmissionService(node.db, node.config, node.clock, node.net.moderator, null);
    const failing = new SubmissionService(node.db, node.config, node.clock, node.net.moderator, new FailingClassifier());
    for (const service of [none, failing]) {
      await expect(service.submit({ payload: buildMessagePayload(draft(node)), author_signature: null, consents: CONSENTS }, { clientIdentifier: "198.51.100.9" })).rejects.toMatchObject({
        status: 503,
        code: "moderation_unavailable",
      });
    }
  });

  it("requires the matching seal key for sealed messages and refuses it for public ones", async () => {
    const node = await legalOnlyNode();
    const { payload } = await sealedSubmission(node, draft(node));
    await expect(submitPayload(node, payload)).rejects.toMatchObject({ code: "seal_key_required" });
    await expect(submitPayload(node, payload, toBase64url(new Uint8Array(32)))).rejects.toMatchObject({ code: "seal_key_mismatch" });
    await expect(submitPayload(node, buildMessagePayload(draft(node)), toBase64url(new Uint8Array(32)))).rejects.toMatchObject({ code: "seal_key_unexpected" });
  });
});

describe("sealed family messages (Section 47)", () => {
  it("publish, verify without the key, stay hidden from public reads and open with the family key", async () => {
    const node = await legalOnlyNode();
    const d = draft(node, { content: "Моим правнукам: эту историю о нашей семье должны знать только вы.", contextNote: "Private note for the family." });
    const { payload, key, secret } = await sealedSubmission(node, d);
    const r = await submitPayload(node, payload, toBase64url(key));
    await submitPayload(node, buildMessagePayload(draft(node)), null, "198.51.100.10");
    node.clock.advance(73 * HOUR + 61 * 60_000);
    const steps = await node.coordinator.drain();
    expect(steps.map((s) => s.action)).toContain("published");

    const all = await node.read.listMessages({});
    const sealed = all.items.find((m) => m.message_id === r.status.message_id)!;
    expect(sealed.content).toBeNull();
    expect(sealed.sealed).not.toBeNull();
    expect((await node.read.listMessages({ q: "правнукам" })).items).toHaveLength(0);
    for (let i = 0; i < 10; i++) expect((await node.read.randomMessage())!.sealed).toBeNull();

    const byFamily = (await node.read.listMessages({ lineage_tag: payload.lineage!.tag })).items;
    expect(byFamily).toHaveLength(1);
    const opened = openSealed(deriveSealKey(secret, node.net.networkId, byFamily[0]!.sealed!.nonce), byFamily[0]!.sealed as never);
    expect(opened).toEqual({ content: d.content, context_note: "Private note for the family." });
    expect(() => openSealed(deriveSealKey(newFamilySecret(), node.net.networkId, byFamily[0]!.sealed!.nonce), byFamily[0]!.sealed as never)).toThrow();

    const cert = await node.read.certificate(r.status.message_id);
    expect(verifyMessageCertificate(JSON.parse(JSON.stringify(cert)), node.net.genesisHash).ok).toBe(true);
    expect((await verifyStoredArchive(node.store, node.net.genesis)).ok).toBe(true);
  });
});
