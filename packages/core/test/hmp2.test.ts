import { describe, expect, it } from "vitest";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { generateKeyPair, v2 } from "@humanity/protocol";
import { ManualClock, hmp2 } from "../src/index.js";

const NET = "humanity-core-test";
const clock = new ManualClock(new Date("2026-11-30T12:00:00Z"));

async function db() {
  const d = new SqliteDatabase(":memory:");
  await migrate(d, initialMigrations);
  return d;
}

const body = (content: string): v2.MemoryBody => ({
  language: "en",
  display_name: null,
  identity_type: "anonymous",
  authorship: "human",
  assisted_by: null,
  origin: null,
  recipient: { type: "next_generation", year: null },
  category: "other",
  content,
  context_note: null,
  lineage: null,
});

const mem = (key = generateKeyPair(), text = "A memory written for a unit test of the node.") =>
  v2.createEvent({ network: NET, kind: "memory", body: body(text), createdAt: "2026-11-30T11:00:00Z" }, key.secretKey, key.publicKey);

describe("HMP 2 event store", () => {
  it("withholds retracted events regardless of arrival order, and follows key rotation", async () => {
    const store = new hmp2.EventStore(await db(), NET, clock);
    const a = generateKeyPair();
    const b = generateKeyPair();
    const m1 = mem(a, "The first memory of this author, retracted later on.");
    const m2 = mem(a, "The second memory of this author, retracted by the next key.");
    const r1 = v2.createEvent({ network: NET, kind: "retraction", body: { target: m1.id, reason: "mistake", note: null } }, a.secretKey, a.publicKey);
    // The retraction arrives before its target.
    await store.put(r1.signed as hmp2.SignedEvent, r1.id);
    await store.put(m1.signed as hmp2.SignedEvent, m1.id);
    expect((await store.get(m1.id))?.withheld).toEqual({ reason: "retracted", by: r1.id });
    // The author rotates to b; b retracts an earlier memory of a.
    await store.put(m2.signed as hmp2.SignedEvent, m2.id);
    const rot = v2.createEvent({ network: NET, kind: "key_rotation", body: { new_key: b.publicKey, reason: "rotation", compromised_since: null, new_key_sig: v2.signKeyLink(b.secretKey, a.publicKey) } }, a.secretKey, a.publicKey);
    await store.put(rot.signed as hmp2.SignedEvent, rot.id);
    const r2 = v2.createEvent({ network: NET, kind: "retraction", body: { target: m2.id, reason: "other", note: null } }, b.secretKey, b.publicKey);
    await store.put(r2.signed as hmp2.SignedEvent, r2.id);
    expect((await store.get(m2.id))?.withheld?.reason).toBe("retracted");
    // Withheld events are not listed, but remain accounted for in scope identifiers.
    const listed = (await store.ids({})).ids;
    expect(listed).not.toContain(m1.id);
    expect((await store.scopeIds(["memory"], 0, 0)).tombstoned).toEqual([m1.id, m2.id].sort());
    expect(await store.put(m1.signed as hmp2.SignedEvent, m1.id)).toBe("exists");
  });

  it("applies a configured filter list to events already held and arriving later", async () => {
    const d = await db();
    const listKey = generateKeyPair();
    const early = mem();
    const late = mem(undefined, "A memory that arrives after the filter list.");
    const list = v2.createEvent(
      { network: NET, kind: "filter_list", body: { label: "L", policy: "Test.", entries: v2.toIdSet([early.id, late.id]).map((id) => ({ id, reason: "spam" as const })), replaces: null } },
      listKey.secretKey,
      listKey.publicKey,
    );
    const store = new hmp2.EventStore(d, NET, clock, { filterLists: [list.id] });
    await store.put(early.signed as hmp2.SignedEvent, early.id);
    await store.put(list.signed as hmp2.SignedEvent, list.id);
    await store.put(late.signed as hmp2.SignedEvent, late.id);
    expect((await store.get(early.id))?.withheld?.reason).toBe("filtered");
    expect((await store.get(late.id))?.withheld?.reason).toBe("filtered");
    // A store that does not apply the list serves both.
    const other = new hmp2.EventStore(await db(), NET, clock);
    await other.put(list.signed as hmp2.SignedEvent, list.id);
    await other.put(early.signed as hmp2.SignedEvent, early.id);
    expect((await other.get(early.id))?.withheld).toBeNull();
  });

  it("pages by cursor and filters by segment", async () => {
    const store = new hmp2.EventStore(await db(), NET, clock);
    const ids: string[] = [];
    for (let i = 0; i < 25; i++) {
      const m = mem(undefined, `Memory ${i} for paging through the node store.`);
      ids.push(m.id);
      await store.put(m.signed as hmp2.SignedEvent, m.id);
    }
    const seen: string[] = [];
    let after: string | undefined;
    for (;;) {
      const page = await store.ids({ after, limit: 10 });
      seen.push(...page.ids);
      after = page.next;
      if (!page.more) break;
    }
    expect(seen).toEqual(ids);
    const seg = await store.ids({ segmentBits: 2, segment: 3, limit: 100 });
    expect(seg.ids).toEqual(ids.filter((id) => v2.segmentOf(id, 2) === 3));
    expect(() => hmp2.segmentRange(2, 4)).toThrow();
  });
});

describe("HMP 2 relay and Guardian services", () => {
  it("enforces policy, rate limits and the content check", async () => {
    const policy = { ...hmp2.defaultRelayPolicy(NET, "secret-for-tests-0123456789"), minDifficulty: {}, defaultMinDifficulty: 0, dailyLimitPerClient: 2 };
    const relay = new hmp2.RelayService(await db(), policy, clock, async (e) => (e.body.content.includes("FORBIDDEN") ? { ok: false, status: 403, code: "illegal_content", message: "no" } : { ok: true }));
    expect((await relay.submit(mem().signed, "client-1")).status).toBe(202);
    await expect(relay.submit(mem(undefined, "This text contains FORBIDDEN words in it.").signed, "client-1")).rejects.toMatchObject({ code: "illegal_content" });
    await expect(relay.submit(mem().signed, "client-1")).rejects.toMatchObject({ status: 429 });
    expect((await relay.submit(mem().signed, "client-2")).status).toBe(202);
    await expect(relay.event("00".repeat(32))).rejects.toMatchObject({ status: 404 });
  });

  it("copies within a storage limit from an untrusted peer and rejects what does not verify", async () => {
    const source = new hmp2.EventStore(await db(), NET, clock);
    for (let i = 0; i < 20; i++) {
      const m = mem(undefined, `Memory ${i} offered by an untrusted peer to a Guardian.`);
      await source.put(m.signed as hmp2.SignedEvent, m.id);
    }
    const tampered = mem();
    const forged = { ...tampered.signed, event: { ...tampered.signed.event, created_at: "2020-01-01T00:00:00Z" } };
    const peer: hmp2.PeerClient = {
      name: "untrusted",
      async list(q) {
        const page = await source.list({ after: q.after, limit: q.limit, segmentBits: q.segmentBits, segment: q.segment });
        return { events: q.after ? page.events : [forged, ...page.events], next: page.next, more: page.more };
      },
    };
    const target = new hmp2.EventStore(await db(), NET, clock);
    const oneEvent = (await source.stats()).bytes / 20;
    const sync = new hmp2.GuardianSync(target, [peer], { segmentBits: 0, segments: [] }, clock, Math.floor(oneEvent * 5.5));
    const r = await sync.syncOnce();
    expect(r.quota_reached).toBe(true);
    expect(r.peers[0]!.rejected).toBe(1);
    expect(r.peers[0]!.rejected_examples[0]!.codes).toContain("signature");
    expect((await target.stats()).events).toBe(5);
  });

  it("commits to held events and serves timestamp proofs received from others", async () => {
    const d = await db();
    const store = new hmp2.EventStore(d, NET, clock);
    const ms = [mem(), mem(), mem()];
    for (const m of ms) await store.put(m.signed as hmp2.SignedEvent, m.id);
    const ts = new hmp2.TimestampService({ db: d, network: NET, clock, calendars: [], fetchFn: null, headers: null, minConfirmations: 6 });
    const roots = await ts.prepare();
    expect(roots).toHaveLength(1);
    expect(await ts.prepare()).toEqual([]);
    expect(await ts.submit()).toEqual([]);
    const ids = v2.toIdSet(ms.map((m) => m.id));
    expect(roots[0]).toBe(v2.setRoot(ids));
    const commitment = v2.buildTimestampCommitment(NET, ids);
    const proof = { protocol: "HMP", version: 2, type: "timestamp_proof", id: ids[1], commitment, inclusion_proof: v2.setInclusionProof(ids, ids[1]!), ots: "AAAA" };
    expect((await ts.accept(proof)).digest).toBe(v2.timestampDigest(commitment));
    expect((await ts.proofs(ids[1]!)).proofs).toHaveLength(1);
    await expect(ts.accept({ ...proof, id: ids[0] })).rejects.toMatchObject({ code: "invalid_timestamp_proof" });
    const files = await hmp2.exportArchiveV2(store, ts);
    const report = v2.verifyArchiveV2(files);
    expect(report.ok).toBe(true);
    expect(report.timestamps_without_ots).toEqual([roots[0]]);
  });
});
