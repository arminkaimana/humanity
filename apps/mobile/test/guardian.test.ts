import { describe, expect, it } from "vitest";
import { ManualClock } from "@humanity/core";
import { generateKeyPair, v2 } from "@humanity/protocol";
import { blockers, clampQuotaMb, clearGuardian, defaultGuardianSettings, guardianStats, rankSegments, syncGuardian, type GuardianSettings } from "../src/logic/guardian";
import { prepareGuardian } from "../src/logic/schema";
import { NET, memory, memoryDb, testRelay } from "./helpers";

const clock = new ManualClock(new Date("2026-11-30T12:00:00Z"));

async function relayWith(n: number) {
  const r = await testRelay({ minDifficulty: 0 });
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const m = memory(`Guardian test memory number ${i}, padded to a realistic length for storage.`);
    await r.relay.store.put(m.signed, m.id);
    ids.push(m.id);
  }
  return { ...r, ids };
}

const settings = (base: string, patch: Partial<GuardianSettings> = {}): GuardianSettings => ({ ...defaultGuardianSettings(), enabled: true, relays: [base], segmentBits: 0, segments: [], network: NET, ...patch });

describe("the built-in Guardian", () => {
  it("copies and verifies every event of the whole archive", async () => {
    const r = await relayWith(12);
    const db = memoryDb();
    await prepareGuardian(db);
    const run = await syncGuardian(db, settings(r.base), NET, clock, r.fetchFn);
    expect(run.report.ok).toBe(true);
    expect(run.report.peers[0]!.stored).toBe(12);
    expect((await guardianStats(db, NET, clock)).events).toBe(12);
    const again = await syncGuardian(db, settings(r.base), NET, clock, r.fetchFn);
    expect(again.report.peers[0]!.stored).toBe(0);
  });

  it("keeps only the chosen segment", async () => {
    const r = await relayWith(16);
    const db = memoryDb();
    await prepareGuardian(db);
    await syncGuardian(db, settings(r.base, { segmentBits: 1, segments: [0] }), NET, clock, r.fetchFn);
    const kept = (await db.all<{ id: string }>("SELECT id FROM hmp2_events")).map((x) => x.id);
    expect(kept.length).toBe(r.ids.filter((id) => v2.segmentOf(id, 1) === 0).length);
    expect(kept.every((id) => v2.segmentOf(id, 1) === 0)).toBe(true);
  });

  it("stops at the storage limit", async () => {
    const r = await relayWith(40);
    const db = memoryDb();
    await prepareGuardian(db);
    // A limit far below one megabyte, set directly for the test (the app never offers less than 10 MB).
    const s = settings(r.base, { quotaMb: 10 });
    const tinyFetch = r.fetchFn;
    const run = await syncGuardian(db, s, NET, clock, tinyFetch);
    expect(run.report.quota_reached).toBe(false);
    const { bytes } = await guardianStats(db, NET, clock);
    const limit = Math.ceil(bytes / 2);
    await clearGuardian(db);
    const { EventStore, GuardianSync, HttpRelayClient } = await import("@humanity/core/portable");
    const sync = new GuardianSync(new EventStore(db, NET, clock), [new HttpRelayClient(r.base, tinyFetch)], { segmentBits: 0, segments: [] }, clock, limit);
    const capped = await sync.syncOnce();
    expect(capped.quota_reached).toBe(true);
    expect(capped.stats.bytes).toBeLessThanOrEqual(limit);
    expect(capped.stats.events).toBeGreaterThan(0);
    expect(capped.stats.events).toBeLessThan(40);
  });

  it("refuses events that do not verify", async () => {
    const r = await relayWith(2);
    const db = memoryDb();
    await prepareGuardian(db);
    const bad = memory("An event changed after signing and served by a dishonest relay.");
    const forged = { ...bad.signed, event: { ...bad.signed.event, body: { ...bad.signed.event.body, content: "Forged content that was never signed by anyone at all." } } };
    const run = await syncGuardian(db, settings(r.base), NET, clock, async (url) => new Response(JSON.stringify({ events: [forged], next: "1", more: false }), { status: url.includes("/v2/events") ? 200 : 404 }));
    expect(run.report.peers[0]!.rejected).toBe(1);
    expect((await guardianStats(db, NET, clock)).events).toBe(0);
  });

  it("runs automatically only when the person's conditions are met", () => {
    const s = settings("https://relay.example");
    expect(blockers(s, { connection: "wifi", power: "charging" })).toEqual([]);
    expect(blockers(s, { connection: "cellular", power: "charging" })).toEqual(["needs_wifi"]);
    expect(blockers(s, { connection: "wifi", power: "unplugged" })).toEqual(["needs_charging"]);
    expect(blockers(s, { connection: "wifi", power: "unknown" })).toEqual(["needs_charging"]);
    expect(blockers({ ...s, wifiOnly: false, chargingOnly: false }, { connection: "cellular", power: "unplugged" })).toEqual([]);
    expect(blockers(s, { connection: "none", power: "full" })).toEqual(["offline"]);
    expect(blockers({ ...s, enabled: false }, { connection: "wifi", power: "full" })).toEqual(["disabled"]);
    expect(blockers({ ...s, segmentBits: 4, segments: [] }, { connection: "wifi", power: "full" })).toEqual(["no_segment"]);
    expect(blockers(s, { connection: "wifi", power: "full" }, { bytes: 50 * 1024 * 1024 })).toEqual(["quota_full"]);
    expect(defaultGuardianSettings()).toMatchObject({ enabled: false, wifiOnly: true, chargingOnly: true });
  });

  it("limits storage to 10 MB … 5 GB", () => {
    expect(clampQuotaMb(1)).toBe(10);
    expect(clampQuotaMb(100000)).toBe(5120);
    expect(clampQuotaMb(Number.NaN)).toBe(10);
    expect(clampQuotaMb(200)).toBe(200);
  });

  it("prefers segments that fewer Guardians announced", () => {
    const manifest = (bits: number, segment: number, key = generateKeyPair()) =>
      v2.createEvent(
        { network: NET, kind: "manifest", body: { label: null, scope: { kinds: ["memory"], segment_bits: bits, segment }, count: 0, merkle_root: v2.EMPTY_SET_ROOT, as_of: "2026-11-30T12:00:00Z" } },
        key.secretKey,
        key.publicKey,
      ).signed.event;
    // Segments 0 and 1 (of 4) are each kept by two Guardians; one more keeps the first half (segments 0 and 1); 3 by one.
    const events = [manifest(2, 0), manifest(2, 0), manifest(2, 1), manifest(2, 1), manifest(1, 0), manifest(2, 3)];
    const order = rankSegments(2, events, () => 0.5);
    expect(order[0]).toBe(2);
    expect(order[1]).toBe(3);
    expect(order.slice(2).sort()).toEqual([0, 1]);
    expect(rankSegments(0, events)).toEqual([0]);
  });
});
