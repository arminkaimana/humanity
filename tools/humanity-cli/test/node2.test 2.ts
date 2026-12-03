import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { generateKeyPair, v2 } from "@humanity/protocol";
import { readJsonFile } from "../src/files.js";
import { createMemory, exportNode, importIntoNode, initNode, openNode, publishEvent, savePending, startNode, type Hmp2NodeConfig } from "../src/node2.js";

const NET = "humanity-node-test";
const repoRoot = join(__dirname, "../../..");

function memory(text: string, key = generateKeyPair()) {
  return createMemory({
    network: NET,
    content: text,
    language: "en",
    category: "hopes_for_the_future",
    identityType: "anonymous",
    displayName: null,
    authorship: "human",
    recipient: { type: "next_generation", year: null },
    country: null,
    region: null,
    note: null,
    difficulty: 4,
    prev: null,
    holdHours: 0,
    key,
  });
}

async function post(url: string, body: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${url}/v2/events`, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } });
  return { status: res.status, body: await res.json() };
}

describe("HMP 2 node (Relay and Guardian modes)", () => {
  it("relays, copies, withholds, describes, exports and recovers an archive over HTTP", async () => {
    const dir = mkdtempSync(join(tmpdir(), "humanity-hmp2-"));
    const base = 30000 + Math.floor(Math.random() * 20000);

    // Events written before the relay starts: memories by several authors and a filter list by an independent key.
    const author = generateKeyPair();
    const memories = Array.from({ length: 12 }, (_, i) => memory(`Memory number ${i + 1} for the people who come after us.`, i < 3 ? author : undefined));
    const files = memories.map((m, i) => {
      const f = join(dir, `memory-${i}.json`);
      savePending(f, m.pending);
      return f;
    });
    const listKey = generateKeyPair();
    const filtered = memories[11]!.pending.id;
    const filterList = v2.createEvent(
      { network: NET, kind: "filter_list", body: { label: "Test list", policy: "Entries this test relay does not serve.", entries: [{ id: filtered, reason: "spam" }], replaces: null }, difficulty: 8 },
      listKey.secretKey,
      listKey.publicKey,
    );

    const relayCfg = initNode({ dir: join(dir, "relay"), network: NET, mode: "relay", port: base, minDifficulty: 4, label: "test relay" });
    const cfg = readJsonFile<Hmp2NodeConfig>(relayCfg.config);
    cfg.policy.filter_lists = [filterList.id];
    writeFileSync(relayCfg.config, JSON.stringify(cfg, null, 2));
    const relay = await startNode(relayCfg.config, { quiet: true });
    const fullCfg = initNode({ dir: join(dir, "full"), network: NET, mode: "guardian", port: base + 1, peers: [relay.url] });
    const partCfg = initNode({ dir: join(dir, "part"), network: NET, mode: "guardian", port: base + 2, peers: [relay.url], segments: "1:0" });
    const full = await startNode(fullCfg.config, { quiet: true });
    const stops = [relay, full];
    try {
      const info = await (await fetch(`${relay.url}/v2/info`)).json();
      expect(info).toMatchObject({ type: "relay_info", network: NET, min_difficulty: { memory: 4 }, filter_lists: [filterList.id], accepts_submissions: true });

      // Publishing respects the withdrawal window held on the device.
      const held = memory("A memory that is still inside its withdrawal window today.");
      const heldFile = join(dir, "held.json");
      savePending(heldFile, { ...held.pending, hold_until: "2999-01-01T00:00:00Z" });
      await expect(publishEvent(heldFile, [relay.url])).rejects.toThrow(/withdrawal window/);

      for (const f of files) {
        const r = await publishEvent(f, [relay.url]);
        expect(r.results[0]!.status).toBe(202);
      }
      expect((await publishEvent(files[0]!, [relay.url])).results[0]!.status).toBe(200);
      expect((await post(relay.url, filterList.signed)).status).toBe(202);

      // Refusals by policy and by protocol.
      const weakKey = generateKeyPair();
      const weak = v2.createEvent({ network: NET, kind: "memory", body: { ...(memories[1]!.pending.signed.event.body as v2.MemoryBody), content: "A memory with too little proof of work attached to it." }, difficulty: 0 }, weakKey.secretKey, weakKey.publicKey);
      expect((await post(relay.url, weak.signed)).body.error.code).toBe("difficulty_too_low");
      const tampered = { ...memories[0]!.pending.signed, event: { ...memories[0]!.pending.signed.event, created_at: "2026-01-01T00:00:00Z" } };
      expect((await post(relay.url, tampered)).status).toBe(422);
      const other = v2.createEvent({ network: "humanity-other", kind: "attestation", body: { subject: filtered, claim: "observed" }, difficulty: 8 }, listKey.secretKey, listKey.publicKey);
      expect((await post(relay.url, other.signed)).body.error.code).toBe("network_mismatch");
      const future = v2.createEvent({ network: NET, kind: "attestation", body: { subject: filtered, claim: "observed" }, difficulty: 8, createdAt: "2999-01-01T00:00:00Z" }, listKey.secretKey, listKey.publicKey);
      expect((await post(relay.url, future.signed)).body.error.code).toBe("created_in_future");

      // The filter list applies: the listed event is withheld with a reason, and not listed.
      const withheld = await fetch(`${relay.url}/v2/events/${filtered}`);
      expect(withheld.status).toBe(451);
      expect((await withheld.json()).error.details).toMatchObject({ reason: "filtered", by: filterList.id });

      // The author retracts one of their memories.
      const target = memories[0]!.pending.id;
      const retraction = v2.createEvent({ network: NET, kind: "retraction", body: { target, reason: "author_withdrawal", note: null }, difficulty: 8 }, author.secretKey, author.publicKey);
      expect((await post(relay.url, retraction.signed)).status).toBe(202);
      expect((await fetch(`${relay.url}/v2/events/${target}`)).status).toBe(451);
      // A retraction by someone else does not apply.
      const forged = v2.createEvent({ network: NET, kind: "retraction", body: { target: memories[1]!.pending.id, reason: "other", note: null }, difficulty: 8 }, listKey.secretKey, listKey.publicKey);
      expect((await post(relay.url, forged.signed)).status).toBe(202);
      expect((await fetch(`${relay.url}/v2/events/${memories[1]!.pending.id}`)).status).toBe(200);

      // A full Guardian copies everything the relay serves; a partial one keeps only its segment.
      const fullSync = await full.services.guardian.syncOnce();
      expect(fullSync.ok).toBe(true);
      expect(fullSync.peers[0]!.rejected).toBe(0);
      const served = (await (await fetch(`${relay.url}/v2/ids?limit=1000`)).json()).ids as string[];
      expect(served).not.toContain(target);
      expect(served).not.toContain(filtered);
      // The Guardian may have copied the retracted memory before the retraction arrived; it then withholds it too.
      // Each holder chooses its own filter lists: a copy made before the relay applied its list may keep that event.
      const guardianIds = (await full.services.relay.store.ids({ limit: 1000 })).ids;
      expect(served.every((id) => guardianIds.includes(id))).toBe(true);
      // The only events the Guardian has beyond the relay are its own manifests (signed at start).
      const extra = guardianIds.filter((id) => !served.includes(id));
      for (const id of extra) expect((await full.services.relay.store.get(id))?.signed.event).toMatchObject({ kind: "manifest", author: full.services.key.publicKey });
      const copiedTarget = await full.services.relay.store.get(target);
      if (copiedTarget) expect(copiedTarget.withheld).toMatchObject({ reason: "retracted", by: retraction.id });
      expect((await full.services.guardian.syncOnce()).peers[0]!.fetched).toBe(0);

      const part = await openNode(partCfg.config);
      const partSync = await part.guardian.syncOnce();
      const partIds = (await part.relay.store.ids({ limit: 1000 })).ids;
      expect(partIds.length).toBeGreaterThan(0);
      expect(partIds.length).toBeLessThan(served.length);
      expect(partIds.every((id) => v2.segmentOf(id, 1) === 0)).toBe(true);
      expect(partSync.peers[0]!.rejected).toBe(0);
      part.close();

      // The full Guardian serves its copy read-only, signs a manifest, commits to its events and exports an archive.
      expect((await post(full.url, memories[2]!.pending.signed)).body.error.code).toBe("submissions_closed");
      expect((await (await fetch(`${full.url}/v2/events/${memories[1]!.pending.id}`)).json()).event.kind).toBe("memory");
      const manifests = await full.services.guardian.publishManifests(full.services.key, "full copy");
      expect(manifests).toHaveLength(1);
      const byKind = (await full.services.relay.store.stats()).by_kind;
      expect(manifests[0]!.count).toBe(Object.entries(byKind).reduce((n, [k, c]) => (k === "manifest" ? n : n + c), 0));
      const roots = await full.services.timestamps.prepare();
      expect(roots).toHaveLength(1);
      const proofs = await (await fetch(`${full.url}/v2/timestamps/${memories[1]!.pending.id}`)).json();
      expect(proofs).toEqual({ status: "not_submitted", proofs: [] });
      await full.stop();
      stops.splice(stops.indexOf(full), 1);

      const exportDir = join(dir, "export");
      const report = await exportNode(fullCfg.config, exportDir);
      expect(report.errors).toEqual([]);
      expect(report.ok).toBe(true);
      expect(report.incomplete_manifests).toEqual([]);
      expect(report.interpretation.retractions.find((r) => r.target === memories[1]!.pending.id)?.status).toBe("not_author");
      // The independent Python verifier agrees.
      const py = JSON.parse(execFileSync("python3", ["-I", join(repoRoot, "verifiers/python/hmp2_verify.py"), "archive", exportDir], { encoding: "utf8" }));
      expect(py.ok).toBe(true);
      expect(py.counts).toEqual(report.counts);

      // Recovery: the relay disappears; a new Guardian rebuilds from the export and from the remaining Guardian.
      await relay.stop();
      stops.splice(stops.indexOf(relay), 1);
      const fresh = initNode({ dir: join(dir, "fresh"), network: NET, mode: "guardian", port: base + 3, peers: [`http://127.0.0.1:${base + 1}`] });
      const imported = await importIntoNode(fresh.config, exportDir);
      expect(imported.rejected).toEqual([]);
      expect(imported.stored).toBe(report.counts.events);
      const fullAgain = await startNode(fullCfg.config, { quiet: true });
      stops.push(fullAgain);
      const freshNode = await openNode(fresh.config);
      const again = await freshNode.guardian.syncOnce();
      expect(again.peers[0]!.error).toBeNull();
      expect(again.ok).toBe(true);
      // Everything was already imported; only the manifest the restarted Guardian signed at start is new.
      expect(again.peers[0]!.stored).toBeLessThanOrEqual(1);
      const freshStats = await freshNode.relay.store.stats();
      expect(freshStats.events).toBe(report.counts.events + again.peers[0]!.stored);
      expect(again.peers[0]!.rejected).toBe(0);
      freshNode.close();

      // A node can announce where it serves, as an ordinary signed event.
      const hint = v2.createEvent(
        { network: NET, kind: "peer_hint", body: { roles: ["guardian"], endpoints: [`http://127.0.0.1:${base + 1}`], segments: null, label: "full copy", region: null, status: "active" }, difficulty: 8 },
        fullAgain.services.key.secretKey,
        fullAgain.services.key.publicKey,
      );
      expect(v2.verifySignedEvent(hint.signed).ok).toBe(true);
      expect(readFileSync(join(dir, "full", "README.txt"), "utf8")).toContain("Node key id");
    } finally {
      for (const s of stops) await s.stop();
    }
  }, 60_000);
});
