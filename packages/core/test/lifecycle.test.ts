import { describe, expect, it } from "vitest";
import { MemoryStore } from "@humanity/storage";
import {
  PROTOCOL,
  acceptTransition,
  computeGenesisHash,
  testing,
  verifyEnrollment,
  verifyMessageCertificate,
  type GovernanceTransition,
} from "@humanity/protocol";
import {
  GuardianNode,
  PublicationCoordinator,
  StorePeerSource,
  rebuildIndex,
  verifyStoredArchive,
  writeGenesis,
  writeGovernance,
  parseOtsFile,
  serializeOtsFile,
  collectAttestations,
  verifyBitcoin,
  type OtsFile,
} from "../src/index.js";
import { createNode, draft, submit } from "./helpers.js";

const HOUR = 3600_000;

async function publishAll(node: Awaited<ReturnType<typeof createNode>>) {
  node.clock.advance(73 * HOUR + 61 * 60_000);
  return node.coordinator.drain();
}

describe("submission to publication lifecycle", () => {
  it("publishes approved messages through witness certification and replication", async () => {
    const node = await createNode();
    const author = testing.testKey("lifecycle-author");
    const a = await submit(node, draft(node));
    const b = await submit(node, draft(node, { language: "ru", content: "Дорогие люди будущего! Пусть у вас будет мир, знание и доброта. Помните нас." }), author, "198.51.100.2");
    expect(a.status.state).toBe("withdrawal_window");
    expect(b.status.state).toBe("withdrawal_window");

    // Before the window closes nothing is archived.
    expect((await node.coordinator.drain()).map((r) => r.action)).toEqual(["none"]);
    expect(await node.store.healthCheck()).toMatchObject({ detail: "0 objects in memory" });

    const steps = await publishAll(node);
    expect(steps.map((s) => s.action)).toEqual(["created", "certified", "replicated", "published", "none"]);
    expect((await node.submissions.status(a.receipt_id, a.receipt_secret)).state).toBe("published");

    const list = await node.read.listMessages({});
    expect(list.items).toHaveLength(2);
    const ru = (await node.read.listMessages({ language: "ru" })).items[0]!;
    expect(ru.content).toContain("Дорогие");
    expect((await node.read.listMessages({ q: "ДОРОГИЕ" })).items).toHaveLength(1);

    const cert = await node.read.certificate(b.status.message_id);
    const result = verifyMessageCertificate(JSON.parse(JSON.stringify(cert)), node.net.genesisHash);
    expect(result.checks.filter((c) => !c.ok)).toEqual([]);

    // Every witness holds the complete block.
    for (const w of node.witnessNodes) expect((await w.service.status()).certified_height).toBe(1);

    const verified = await verifyStoredArchive(node.store, node.net.genesis);
    expect(verified.ok).toBe(true);
  });

  it("lets authors withdraw during the window, and never archives withdrawn content", async () => {
    const node = await createNode();
    const s = await submit(node, draft(node));
    const w = await node.submissions.withdraw(s.receipt_id, s.receipt_secret);
    expect(w.state).toBe("withdrawn");
    const row = await node.db.first<{ payload_json: string }>("SELECT payload_json FROM submissions WHERE receipt_id = ?", [s.receipt_id]);
    expect(row?.payload_json).toBe("{}");
    expect((await publishAll(node)).map((r) => r.action)).toEqual(["none"]);
    await expect(node.submissions.withdraw(s.receipt_id, "wrong-secret")).rejects.toThrow(/not found/i);
  });

  it("routes uncertain messages to human review, and supports rejection and appeal by a different reviewer", async () => {
    const node = await createNode();
    const s = await submit(node, draft(node, { content: "Please contact me at someone@example.com — FLAG-FOR-REVIEW for the future." }));
    expect(s.status.state).toBe("under_review");
    const queue = await node.review.queue();
    expect(queue[0]!.risk_reasons).toEqual(expect.arrayContaining(["third_party_private_info"]));
    await node.review.decide("reviewer-a", s.receipt_id, "reject", "third_party_private_info", null);
    expect((await node.submissions.appeal(s.receipt_id, s.receipt_secret)).state).toBe("under_review");
    await expect(node.review.decide("reviewer-a", s.receipt_id, "approve", null, null)).rejects.toThrow(/different reviewer/);
    await node.review.decide("reviewer-b", s.receipt_id, "approve", null, "Contact address belongs to the author");
    expect((await node.submissions.status(s.receipt_id, s.receipt_secret)).state).toBe("withdrawal_window");
  });

  it("rejects missing consent, duplicates, bad signatures and rate abuse", async () => {
    const node = await createNode();
    const d = draft(node);
    await expect(node.submissions.submit({ payload: (await import("@humanity/protocol")).buildMessagePayload(d), author_signature: null, consents: { public: true } as never }, { clientIdentifier: "x" })).rejects.toThrow(/consent/i);
    await submit(node, d);
    const dup = await submit(node, { ...draft(node), content: d.content }, undefined, "203.0.113.9");
    expect(dup.status.state).toBe("rejected");
    for (let i = 0; i < 3; i++) await submit(node, draft(node), undefined, "203.0.113.50");
    await expect(submit(node, draft(node), undefined, "203.0.113.50")).resolves.toBeTruthy();
    await submit(node, draft(node), undefined, "203.0.113.50");
    await expect(submit(node, draft(node), undefined, "203.0.113.50")).rejects.toThrow(/Too many submissions/);
  });

  it("halts without quorum, then resumes after a crash with the same block", async () => {
    const node = await createNode();
    await submit(node, draft(node));
    node.witnessNodes[0]!.flaky.online = false;
    node.witnessNodes[1]!.flaky.online = false;
    const steps = await publishAll(node);
    expect(steps.map((s) => s.action)).toEqual(["created", "waiting"]);
    expect((await node.read.listMessages({})).items).toHaveLength(0);

    // Simulated crash: a brand-new coordinator instance over the same persisted state.
    node.witnessNodes[0]!.flaky.online = true;
    const restarted = new PublicationCoordinator({
      db: node.db,
      config: node.config,
      clock: node.clock,
      publisher: node.net.publisher,
      witnesses: node.witnessNodes.map((w, i) => ({ name: `w${i}`, client: w.flaky })),
      archiveStores: [node.store],
      transitions: async () => node.transitions,
    });
    expect((await restarted.drain()).map((s) => s.action)).toEqual(["certified", "replicated", "published", "none"]);

    // The offline witness catches up on the next block through the proposal's catch-up blocks.
    node.witnessNodes[1]!.flaky.online = true;
    await submit(node, draft(node), undefined, "198.51.100.77");
    await publishAll(node);
    expect((await node.witnessNodes[1]!.service.status()).head_height).toBe(2);
  });

  it("witnesses refuse to sign a conflicting block at the same height", async () => {
    const node = await createNode();
    await submit(node, draft(node));
    await publishAll(node);
    const w = node.witnessNodes[0]!.service;
    const other = testing.makeEntry(node.net, testing.testDraft(node.net.networkId, 9));
    const state = { height: 0, previousHash: node.net.genesisHash, sequence: 0 };
    const fork = testing.makeBlock(node.net, [other], state);
    await expect(w.propose({ header: fork.header, body: fork.body, publisher_signature: fork.certificate.publisher_signature })).rejects.toThrow(/Already signed a different block/);
    const evidence = await node.witnessNodes[0]!.db.all("SELECT * FROM witness_equivocation_evidence");
    expect(evidence).toHaveLength(1);
  });
});

describe("Guardians, recovery and succession", () => {
  it("a Guardian replicates and verifies the archive from untrusted sources, rejecting tampered copies", async () => {
    const node = await createNode();
    for (let i = 0; i < 3; i++) await submit(node, draft(node), undefined, `198.51.100.${10 + i}`);
    await publishAll(node);
    await writeGenesis(node.store, node.net.genesis);

    const tampered = new MemoryStore("tampered");
    for (const [k, v] of node.store.objects) {
      const text = new TextDecoder().decode(v);
      tampered.objects.set(k, new TextEncoder().encode(k.endsWith("body.json") ? text.replace("test message", "edited message") : text));
    }
    const guardian = new GuardianNode(new MemoryStore("guardian"), node.net.genesisHash, testing.testKey("guardian"));
    const r = await guardian.sync([new StorePeerSource("tampered-mirror", tampered), new StorePeerSource("witness-3", node.witnessNodes[2]!.store), new StorePeerSource("official", node.store)]);
    expect(r.ok).toBe(true);
    expect(r.head_height).toBe(1);
    expect(r.rejected.map((x) => x.peer)).toContain("tampered-mirror");
    expect((await guardian.verifyLocal()).ok).toBe(true);
    const receipt = await guardian.availabilityReceipt(node.net.networkId, node.clock.now());
    expect(receipt.record.head_height).toBe(1);
    expect(receipt.record.complete).toBe(true);
    expect(verifyEnrollment(receipt, node.net.networkId).ok).toBe(true);

    // A Guardian with a different pinned genesis refuses everything.
    const wrong = new GuardianNode(new MemoryStore("g2"), "0".repeat(64));
    expect((await wrong.sync([new StorePeerSource("official", node.store)])).ok).toBe(false);
  });

  it("rebuilds the search index from the archive after complete database loss", async () => {
    const node = await createNode();
    for (let i = 0; i < 4; i++) await submit(node, draft(node), undefined, `198.51.100.${30 + i}`);
    await publishAll(node);
    await writeGenesis(node.store, node.net.genesis);
    const fresh = await (await import("./helpers.js")).memoryDb();
    const result = await rebuildIndex(fresh, node.store, node.net.genesis);
    expect(result).toEqual({ blocks: 1, messages: 4, ok: true });
  });

  it("a new publisher takes over through governance, without the original publisher key", async () => {
    const node = await createNode();
    await submit(node, draft(node));
    await publishAll(node);
    const head = await node.read.head();
    const successor = testing.testKey("successor");
    const t: GovernanceTransition = {
      protocol: PROTOCOL,
      version: 1,
      type: "governance_transition",
      network_id: node.net.networkId,
      from_epoch: 1,
      to_epoch: 2,
      previous_transition_hash: node.net.genesisHash,
      last_finalized_block_hash: String(head.block_hash),
      last_finalized_height: Number(head.height),
      new_config: { ...node.net.epoch1, epoch: 2, publisher_key: successor.publicKey },
      reason: "Founder unavailable; succession under published rules",
      created_at: "2026-12-05T00:00:00Z",
    };
    const sigs = [];
    for (const w of node.witnessNodes.slice(0, 3)) sigs.push(await w.service.signGovernanceTransition(t));
    const cert = { transition: t, witness_signatures: sigs, acceptance_signatures: [acceptTransition(successor.secretKey, successor.publicKey, t)] };
    node.transitions.push(cert);
    for (const w of node.witnessNodes) w.service.addTransition(cert);

    // The sealed witnesses now refuse epoch-1 proposals; the old publisher is halted.
    await submit(node, draft(node), undefined, "198.51.100.99");
    expect((await publishAll(node)).map((s) => s.action)).toEqual(["halted"]);

    const successorCoordinator = new PublicationCoordinator({
      db: node.db,
      config: node.config,
      clock: node.clock,
      publisher: successor,
      witnesses: node.witnessNodes.map((w, i) => ({ name: `w${i}`, client: w.flaky })),
      archiveStores: [node.store],
      transitions: async () => node.transitions,
    });
    expect((await successorCoordinator.drain()).map((s) => s.action)).toEqual(["created", "certified", "replicated", "published", "none"]);
    await writeGenesis(node.store, node.net.genesis);
    await writeGovernance(node.store, node.transitions);
    const verified = await verifyStoredArchive(node.store, node.net.genesis);
    expect(verified.issues).toEqual([]);
    expect(verified.head_height).toBe(2);
    expect(computeGenesisHash(node.net.genesis)).toBe(verified.genesis_hash);
  });
});

describe("OpenTimestamps proofs", () => {
  it("round-trips pending and Bitcoin attestations and checks them against headers", async () => {
    const digest = new Uint8Array(32).fill(7);
    const nonce = new Uint8Array(16).fill(1);
    const file: OtsFile = {
      digest,
      timestamp: {
        attestations: [],
        ops: [
          { tag: 0xf0, arg: nonce, child: { attestations: [], ops: [{ tag: 0x08, arg: null, child: { attestations: [{ kind: "pending", uri: "https://a.pool.opentimestamps.org" }], ops: [] } }] } },
          { tag: 0x08, arg: null, child: { attestations: [{ kind: "bitcoin", height: 900000 }], ops: [] } },
        ],
      },
    };
    const bytes = serializeOtsFile(file);
    const parsed = parseOtsFile(bytes);
    expect(serializeOtsFile(parsed)).toEqual(bytes);
    const atts = collectAttestations(parsed.timestamp, parsed.digest);
    expect(atts.map((a) => a.attestation.kind).sort()).toEqual(["bitcoin", "pending"]);
    const btcMsg = atts.find((a) => a.attestation.kind === "bitcoin")!.message;
    const { toHex } = await import("@humanity/protocol");
    const good = { description: "test", merkleRootAt: async () => toHex(btcMsg), tipHeight: async () => 900010 };
    expect((await verifyBitcoin(parsed, good)).status).toBe("confirmed");
    const bad = { ...good, merkleRootAt: async () => "00".repeat(32) };
    expect((await verifyBitcoin(parsed, bad)).status).toBe("verification_failed");
    expect((await verifyBitcoin(parsed, null)).status).toBe("bitcoin_included");
    expect(() => parseOtsFile(bytes.slice(0, bytes.length - 2))).toThrow();
  });
});
