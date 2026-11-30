import { describe, expect, it } from "vitest";
import { MemoryStore } from "@humanity/storage";
import {
  PROTOCOL,
  acceptTransition,
  formatTimestamp,
  signEnrollment,
  testing,
  type GovernanceTransition,
  type GuardianAnnouncement,
  type KeyPair,
  type WitnessCandidacy,
} from "@humanity/protocol";
import { EnrollmentService, GuardianNode, PublicationCoordinator, StorePeerSource, WitnessService, writeGenesis, writeGovernance } from "../src/index.js";
import { createNode, draft, memoryDb, submit, type TestNode } from "./helpers.js";

const HOUR = 3600_000;

function candidacy(node: TestNode, key: KeyPair, overrides: Partial<WitnessCandidacy> = {}): WitnessCandidacy {
  return {
    protocol: PROTOCOL,
    version: 1,
    type: "witness_candidacy",
    network_id: node.net.networkId,
    public_key: key.publicKey,
    endpoint: "https://candidate.example.org",
    operator: { name: "Example Library", organization_type: "library_or_archive", jurisdiction: "NL", infrastructure_provider: "On-premises" },
    fingerprint_urls: ["https://library.example.org/witness", "https://git.example.net/witness-key"],
    contact: null,
    conflicts: "none",
    status: "active",
    created_at: formatTimestamp(node.clock.now()),
    ...overrides,
  };
}

function announcement(node: TestNode, key: KeyPair, overrides: Partial<GuardianAnnouncement> = {}): GuardianAnnouncement {
  return {
    protocol: PROTOCOL,
    version: 1,
    type: "guardian_announcement",
    network_id: node.net.networkId,
    public_key: key.publicKey,
    kind: "full",
    endpoint: "https://mirror.example.net",
    label: "Example mirror",
    region: "Europe",
    status: "active",
    created_at: formatTimestamp(node.clock.now()),
    ...overrides,
  };
}

/** Routes HTTP calls to a WitnessService, as a real Witness node would serve them. */
function witnessFetch(service: WitnessService): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    try {
      let result: unknown;
      if (path === "/v1/witness/status") result = await service.status();
      else if (path === "/v1/witness/proposals") result = await service.propose(JSON.parse(String(init?.body)));
      else if (path === "/v1/witness/certificates") result = (await service.deliverCertificate(JSON.parse(String(init?.body))), { ok: true });
      else return new Response("{}", { status: 404 });
      return Response.json(result);
    } catch (error) {
      return Response.json({ error: { message: (error as Error).message } }, { status: 409 });
    }
  }) as typeof fetch;
}

async function publishAll(node: TestNode) {
  node.clock.advance(73 * HOUR);
  return node.coordinator.drain();
}

describe("participant enrollment (Section 49)", () => {
  it("records a valid candidacy and refuses forged, foreign, stale and replayed records", async () => {
    const node = await createNode();
    const e = new EnrollmentService(node.db, node.config, node.clock, async () => node.transitions);
    const key = testing.testKey("candidate-1");
    const signed = signEnrollment(candidacy(node, key), key.secretKey);
    const r = await e.submit(signed, "198.51.100.1");
    expect(r).toMatchObject({ type: "witness_candidacy", key_id: key.keyId, status: "published_for_review" });
    expect((await e.candidacies())[0]).toMatchObject({ key_id: key.keyId, authorized_in_current_epoch: false });

    await expect(e.submit({ ...signed, record: { ...signed.record, endpoint: "https://evil.example.com" } }, "198.51.100.1")).rejects.toMatchObject({ status: 422, code: "invalid_enrollment_record" });
    await expect(e.submit(signEnrollment(candidacy(node, key, { network_id: "another-network" }), key.secretKey), "198.51.100.1")).rejects.toMatchObject({ code: "invalid_enrollment_record" });
    await expect(e.submit(signed, "198.51.100.1")).rejects.toMatchObject({ status: 409, code: "stale_record" });
    const future = formatTimestamp(new Date(node.clock.now().getTime() + HOUR));
    await expect(e.submit(signEnrollment(candidacy(node, key, { created_at: future }), key.secretKey), "198.51.100.1")).rejects.toMatchObject({ code: "record_in_future" });
    node.clock.advance(8 * 24 * HOUR);
    await expect(e.submit(signed, "198.51.100.1")).rejects.toMatchObject({ code: "record_too_old" });
    await expect(e.submit(signEnrollment(candidacy(node, node.net.publisher), node.net.publisher.secretKey), "198.51.100.1")).rejects.toMatchObject({ code: "key_role_conflict" });

    const withdrawn = await e.submit(signEnrollment(candidacy(node, key, { status: "withdrawn" }), key.secretKey), "198.51.100.1");
    expect(withdrawn.status).toBe("withdrawn");
  });

  it("requires https endpoints on staging and production networks and limits records per client", async () => {
    const node = await createNode();
    const staging = new EnrollmentService(node.db, { ...node.config, environment: "staging" }, node.clock, async () => node.transitions);
    const key = testing.testKey("candidate-local");
    await expect(staging.submit(signEnrollment(candidacy(node, key, { endpoint: "http://127.0.0.1:8811" }), key.secretKey), "198.51.100.2")).rejects.toMatchObject({ code: "https_required" });
    const e = new EnrollmentService(node.db, node.config, node.clock, async () => node.transitions);
    let refused = 0;
    for (let i = 0; i < 35; i++) {
      const k = testing.testKey(`flood-${i}`);
      await e.submit(signEnrollment(announcement(node, k, { endpoint: null, kind: "offline" }), k.secretKey), "198.51.100.3").catch((err: { code: string }) => {
        if (err.code === "rate_limited") refused++;
      });
    }
    expect(refused).toBe(5);
  });

  it("admits a candidate through a governance transition; the publisher then reaches it through its candidacy endpoint", async () => {
    const node = await createNode();
    await submit(node, draft(node));
    expect((await publishAll(node)).map((s) => s.action)).toContain("published");
    const head = await node.read.head();

    // 1. The candidate runs its own Witness and publishes a candidacy.
    const key = testing.testKey("candidate-admitted");
    const candidateTransitions = [...node.transitions];
    const candidateWitness = new WitnessService(await memoryDb(), new MemoryStore("candidate"), key, node.net.genesis, candidateTransitions, node.clock);
    const e = new EnrollmentService(node.db, node.config, node.clock, async () => node.transitions, witnessFetch(candidateWitness));
    await e.submit(signEnrollment(candidacy(node, key), key.secretKey), "198.51.100.4");
    expect(await e.witnessEndpoints()).toEqual([]); // not authorized yet: never contacted

    // 2. The current quorum approves a transition that adds the key; the candidate accepts it.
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
      new_config: { ...node.net.epoch1, epoch: 2, witness_keys: [...node.net.epoch1.witness_keys, key.publicKey], witness_quorum: 4 },
      reason: "Admit an independent Witness (Section 49)",
      created_at: formatTimestamp(node.clock.now()),
    };
    const sigs = [];
    for (const w of node.witnessNodes.slice(0, 3)) sigs.push(await w.service.signGovernanceTransition(t));
    const cert = { transition: t, witness_signatures: sigs, acceptance_signatures: [acceptTransition(key.secretKey, key.publicKey, t)] };
    node.transitions.push(cert);
    for (const w of node.witnessNodes) w.service.addTransition(cert);
    candidateWitness.addTransition(cert);

    expect((await e.candidacies())[0]!.authorized_in_current_epoch).toBe(true);
    expect((await e.witnessEndpoints()).map((w) => w.url)).toEqual(["https://candidate.example.org"]);
    expect((await e.invitation()).current_epoch).toMatchObject({ epoch: 2, witness_quorum: 4, witnesses_with_public_candidacy: 1 });

    // 3. With one original Witness offline, the quorum of 4 is reached only with the new Witness's signature.
    node.witnessNodes[3]!.flaky.online = false;
    const coordinator = new PublicationCoordinator({
      db: node.db,
      config: node.config,
      clock: node.clock,
      publisher: node.net.publisher,
      witnesses: node.witnessNodes.map((w, i) => ({ name: `witness-${i + 1}`, client: w.flaky })),
      discoverWitnesses: () => e.witnessEndpoints(),
      archiveStores: [node.store],
      transitions: async () => node.transitions,
    });
    await submit(node, draft(node), undefined, "198.51.100.5");
    node.clock.advance(73 * HOUR);
    expect((await coordinator.drain()).map((s) => s.action)).toContain("published");
    const block = await node.read.block(2);
    expect((block as { certificate: { witness_signatures: { key_id: string }[] } }).certificate.witness_signatures.map((s) => s.key_id)).toContain(key.keyId);
    expect((await candidateWitness.status()).head_height).toBe(2);
  });

  it("lists announced Guardians and compares their availability receipts with its own history", async () => {
    const node = await createNode();
    await submit(node, draft(node));
    await publishAll(node);
    await writeGenesis(node.store, node.net.genesis);
    await writeGovernance(node.store, node.transitions);
    const e = new EnrollmentService(node.db, node.config, node.clock, async () => node.transitions);

    const key = testing.testKey("guardian-1");
    const guardian = new GuardianNode(new MemoryStore("guardian"), node.net.genesisHash, key);
    expect((await guardian.sync([new StorePeerSource("official", node.store)])).ok).toBe(true);
    const receipt = await guardian.availabilityReceipt(node.net.networkId, node.clock.now());
    await expect(e.submit(receipt, "198.51.100.6")).rejects.toMatchObject({ code: "guardian_not_announced" });

    await e.submit(signEnrollment(announcement(node, key), key.secretKey), "198.51.100.6");
    expect(await e.submit(receipt, "198.51.100.6")).toMatchObject({ consistent: true });
    expect((await e.guardians())[0]).toMatchObject({ guardian_key_id: key.keyId, last_verified_height: 1, receipt_consistent: 1, receipt_complete: 1 });
    expect((await node.read.networkStatus()).guardians).toMatchObject({ full_self_reported: 1, with_consistent_receipts: 1 });

    node.clock.advance(60_000);
    const forked = signEnrollment({ ...receipt.record, head_hash: "ab".repeat(32), checked_at: formatTimestamp(node.clock.now()) }, key.secretKey);
    expect(await e.submit(forked, "198.51.100.6")).toMatchObject({ consistent: false });
    node.clock.advance(60_000);
    const ahead = signEnrollment({ ...receipt.record, head_height: 9, checked_at: formatTimestamp(node.clock.now()) }, key.secretKey);
    expect(await e.submit(ahead, "198.51.100.6")).toMatchObject({ consistent: null });
    await expect(e.submit(ahead, "198.51.100.6")).rejects.toMatchObject({ code: "stale_record" });

    node.clock.advance(60_000);
    await e.submit(signEnrollment(announcement(node, key, { status: "withdrawn" }), key.secretKey), "198.51.100.6");
    expect(await e.guardians()).toEqual([]);
  });
});
