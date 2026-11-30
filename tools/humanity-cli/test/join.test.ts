import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AdminAuth, systemClock } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { KeywordTestClassifier } from "@humanity/moderation";
import { PROTOCOL, acceptTransition, computeTransitionHash, formatTimestamp, keyIdOf, randomBytes, toHex, type GovernanceTransition } from "@humanity/protocol";
import { HumanityClient, CONSENT_KEYS, prepareSubmission, signAdminRequest, type Consents } from "@humanity/sdk";
import { readJsonFile, readKeyFile } from "../src/files.js";
import { announceGuardian, checkWitness, joinGuardian, joinWitness, planWitnessSet } from "../src/join.js";
import { createDevnet } from "../src/network.js";
import { runGuardian, startPublisherNode, startWitnessNode } from "../src/runtime.js";

const consents = Object.fromEntries(CONSENT_KEYS.map((k) => [k, true])) as unknown as Consents;

describe("joining a running network (Section 49)", () => {
  it("a new Witness joins with one command and is admitted by the quorum; a Guardian joins and reports", async () => {
    process.env.HUMANITY_ABUSE_SECRET = "join-test-abuse-secret-0123456789abcdef";
    const dir = mkdtempSync(join(tmpdir(), "humanity-join-"));
    const base = 21000 + Math.floor(Math.random() * 20000);
    const net = createDevnet({ dir: join(dir, "net"), networkId: "humanity-join-test", witnesses: 4, quorum: 3, basePort: base, repoRoot: join(__dirname, "../../.."), withdrawalWindowHours: 0, blockIntervalMinutes: 0 });
    const witnesses = [];
    for (const cfg of net.witnessConfigs) witnesses.push(await startWitnessNode(cfg, { quiet: true }));
    const publisher = await startPublisherNode(net.publisherConfig, { classifier: new KeywordTestClassifier(), quiet: true });
    const stops = [publisher, ...witnesses];
    try {
      // The operator registers its administrator key (for importing transitions).
      const adminDb = new SqliteDatabase(join(dir, "net", "data", "publisher", "humanity.sqlite"));
      await migrate(adminDb, initialMigrations);
      const admin = readKeyFile(net.adminKeyFile);
      await new AdminAuth(adminDb, systemClock).addUser(admin.publicKey, "operator", "operator_admin");
      adminDb.close();

      const client = new HumanityClient(publisher.url);
      const publish = async (content: string) => {
        const p = await prepareSubmission({ networkId: net.genesis.network_id, language: "en", identityType: "anonymous", authorship: "human", recipient: { type: "next_generation" }, category: "hopes_for_the_future", content, consentVersion: "1.0", moderationPolicyVersion: "1.0" });
        await client.submit(p.payload, p.authorSignature, consents, null);
        return publisher.coordinator.drain();
      };
      expect((await publish("A first message, written before any new Witness joined the network.")).map((s) => s.action)).toContain("published");

      // 1. One command prepares the candidate's node and submits its signed candidacy.
      const port = base + 20;
      const joined = await joinWitness({
        network: publisher.url,
        genesisHash: net.genesisHash,
        dir: join(dir, "candidate"),
        endpoint: `http://127.0.0.1:${port}`,
        jurisdiction: "nl",
        provider: "On-premises",
        organizationType: "library_or_archive",
        name: "Example Library",
        contact: null,
        conflicts: "none",
        fingerprintUrls: ["https://library.example.org/witness"],
        port,
        docker: false,
        submit: true,
      });
      expect(joined.submitted).toMatchObject({ status: "published_for_review" });
      await expect(joinWitness({ ...joinedOptions(), dir: join(dir, "wrong"), genesisHash: "0".repeat(64) })).rejects.toThrow(/not the pinned/);
      const candidate = await startWitnessNode(join(dir, "candidate", "witness.json"), { quiet: true });
      stops.push(candidate);
      const check = await checkWitness(join(dir, "candidate", "witness.json"), `http://127.0.0.1:${port}`);
      expect(check.checks.filter((c) => !c.ok).map((c) => c.check)).toEqual(["endpoint uses https"]); // local test endpoint only

      // 2. The current Witnesses plan and approve the new set; the candidate accepts.
      const plan = await planWitnessSet({ network: publisher.url, genesisHash: net.genesisHash, add: [joined.key_id], remove: [] });
      expect(plan.summary).toMatchObject({ witnesses: 5, quorum: 4, tolerates_faulty: 1 });
      const head = (await client.status()).head as { height: number; block_hash: string };
      const t: GovernanceTransition = {
        protocol: PROTOCOL,
        version: 1,
        type: "governance_transition",
        network_id: net.genesis.network_id,
        from_epoch: 1,
        to_epoch: 2,
        previous_transition_hash: net.genesisHash,
        last_finalized_block_hash: head.block_hash,
        last_finalized_height: head.height,
        new_config: { ...plan.new_config, epoch: 2 } as GovernanceTransition["new_config"],
        reason: "Admit an independent Witness",
        created_at: formatTimestamp(new Date()),
      };
      const sigs = [];
      for (const w of witnesses.slice(0, 3)) sigs.push(await w.service.signGovernanceTransition(t));
      const key = readKeyFile(join(dir, "candidate", "keys", "witness.key.json"));
      const cert = { transition: t, witness_signatures: sigs, acceptance_signatures: [acceptTransition(key.secretKey, key.publicKey, t)] };
      for (const w of [...witnesses, candidate]) w.service.addTransition(cert);

      // 3. The operator imports the certificate through the signed administrative endpoint.
      const body = JSON.stringify(cert);
      const path = "/v1/admin/governance/transitions";
      const res = await fetch(`${publisher.url}${path}`, { method: "POST", body, headers: { "content-type": "application/json", authorization: signAdminRequest(admin.secretKey, admin.publicKey, "POST", path, body, Math.floor(Date.now() / 1000), toHex(randomBytes(16))) } });
      expect(await res.json()).toMatchObject({ ok: true, epoch: 2, transition_hash: computeTransitionHash(t) });
      const forged = { ...cert, witness_signatures: sigs.slice(0, 1) };
      const forgedBody = JSON.stringify({ ...forged, transition: { ...t, reason: "forged" } });
      const refused = await fetch(`${publisher.url}${path}`, { method: "POST", body: forgedBody, headers: { "content-type": "application/json", authorization: signAdminRequest(admin.secretKey, admin.publicKey, "POST", path, forgedBody, Math.floor(Date.now() / 1000), toHex(randomBytes(16))) } });
      expect(refused.status).toBe(422);

      // 4. With an original Witness down, the new quorum of 4 is reached only through the newcomer, which the
      //    publisher finds through its candidacy endpoint (it is not in the publisher's configuration).
      await witnesses[3]!.stop();
      stops.splice(stops.indexOf(witnesses[3]!), 1);
      expect(readJsonFile<{ witnesses: { url: string }[] }>(net.publisherConfig).witnesses.map((w) => w.url)).not.toContain(`http://127.0.0.1:${port}`);
      expect((await publish("A second message, certified with the help of the newly admitted Witness.")).map((s) => s.action)).toContain("published");
      const block = (await (await fetch(`${publisher.url}/v1/blocks/2`)).json()) as { certificate: { witness_signatures: { key_id: string }[] } };
      expect(block.certificate.witness_signatures.map((s) => s.key_id)).toContain(keyIdOf(key.publicKey));
      const invitation = (await (await fetch(`${publisher.url}/v1/enrollment/invitation`)).json()) as { current_epoch: { epoch: number; witnesses_with_public_candidacy: number } };
      expect(invitation.current_epoch).toMatchObject({ epoch: 2, witnesses_with_public_candidacy: 1 });

      // 5. A Guardian joins with one command, syncs, verifies and reports a consistent receipt.
      const g = await joinGuardian({ network: publisher.url, genesisHash: net.genesisHash, dir: join(dir, "guardian"), kind: "full", endpoint: null, label: "Test Guardian", region: null, port: base + 30, docker: false, announce: true });
      expect(g.announced).toMatchObject({ status: "active" });
      const synced = await runGuardian(join(dir, "guardian", "guardian.json"), { once: true, quiet: true });
      expect(synced.report).toMatchObject({ ok: true, head_height: 2 });
      const listed = (await (await fetch(`${publisher.url}/v1/enrollment/guardians`)).json()) as { guardian_key_id: string; receipt_consistent: number; last_verified_height: number }[];
      expect(listed).toEqual([expect.objectContaining({ guardian_key_id: g.key_id, receipt_consistent: 1, last_verified_height: 2 })]);
      expect(readFileSync(join(dir, "guardian", "README.txt"), "utf8")).toContain(net.genesisHash);

      // 6. A private Guardian sends nothing; announcing it later is one command.
      const p = await joinGuardian({ network: publisher.url, genesisHash: net.genesisHash, dir: join(dir, "private"), kind: "offline", endpoint: null, label: null, region: null, port: base + 31, docker: false, announce: false });
      expect(p.key_id).toBeNull();
      await runGuardian(join(dir, "private", "guardian.json"), { once: true, quiet: true });
      expect(((await (await fetch(`${publisher.url}/v1/enrollment/guardians`)).json()) as unknown[]).length).toBe(1);
      const a = await announceGuardian({ config: join(dir, "private", "guardian.json"), network: publisher.url, label: "Former private Guardian" });
      expect(a.submitted).toMatchObject({ status: "active" });
      await runGuardian(join(dir, "private", "guardian.json"), { once: true, quiet: true });
      const both = (await (await fetch(`${publisher.url}/v1/enrollment/guardians`)).json()) as { guardian_key_id: string; kind: string; receipt_consistent: number }[];
      expect(both.find((x) => x.guardian_key_id === a.key_id)).toMatchObject({ kind: "offline", receipt_consistent: 1 });
    } finally {
      for (const s of stops) await s.stop().catch(() => undefined);
    }

    function joinedOptions() {
      return { network: publisher.url, genesisHash: net.genesisHash, dir: "", endpoint: "https://x.example.org", jurisdiction: "NL", provider: "p", organizationType: "other", name: null, contact: null, conflicts: "none", fingerprintUrls: [], port: 1, docker: false, submit: false };
    }
  }, 120_000);
});
