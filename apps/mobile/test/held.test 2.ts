import { describe, expect, it } from "vitest";
import { ManualClock } from "@humanity/core";
import { v2 } from "@humanity/protocol";
import { checkDraft, emptyDraft, memoryBody, memoryDifficulty, signMemory } from "../src/logic/compose";
import { HeldStore, isHeld, outcomeOf } from "../src/logic/held";
import { RelayClient } from "../src/logic/relay";
import { preparePersonal } from "../src/logic/schema";
import { NET, memoryDb, testRelay } from "./helpers";

async function setup(minDifficulty = 4) {
  // Memories are signed with the device's real clock, so the relay's clock starts at the real time.
  const clock = new ManualClock(new Date());
  const r = await testRelay({ minDifficulty, clock });
  const db = memoryDb();
  await preparePersonal(db);
  const held = new HeldStore(db, () => clock.now());
  const client = new RelayClient(r.base, r.fetchFn);
  return { ...r, clock, held, client };
}

async function signed(client: RelayClient, text = "A letter written by a unit test, never sent to any real relay.") {
  const info = await client.info();
  const draft = { ...emptyDraft("en"), content: text };
  expect(checkDraft(draft, new Date().getUTCFullYear())).toEqual([]);
  let progress = 0;
  const r = await signMemory(info.network, memoryBody(draft), v2.generateKeyPair(), memoryDifficulty(info.min_difficulty), { onProgress: () => void progress++ });
  return { ...r, progress };
}

describe("writing, holding and publishing", () => {
  it("signs at the relay's minimum, holds for 24 hours, refuses early publishing without confirmation, then publishes", async () => {
    const { held, client, clock, relay } = await setup(6);
    const s = await signed(client);
    expect(v2.leadingZeroBits(s.id)).toBeGreaterThanOrEqual(6);
    const m = await held.hold(s.signed, NET);
    expect(Date.parse(m.hold_until) - clock.now().getTime()).toBeGreaterThan(24 * 3600_000 - 2000);
    expect(isHeld(m, clock.now())).toBe(true);

    await expect(held.publish(m.id, client)).rejects.toThrow(/withdrawal window/);
    expect(await relay.store.has(m.id)).toBe(false);

    clock.advance(24 * 3600_000 + 1000);
    const r = await held.publish(m.id, client);
    expect(r.state).toBe("published");
    expect(await relay.store.has(m.id)).toBe(true);
    expect((await held.get(m.id))!.state).toBe("published");
    await expect(held.publish(m.id, client)).rejects.toThrow(/already/);
  });

  it("publishes early only with the separate confirmation", async () => {
    const { held, client, relay } = await setup();
    const m = await held.hold((await signed(client)).signed, NET);
    expect((await held.publish(m.id, client, { early: true })).state).toBe("published");
    expect(await relay.store.has(m.id)).toBe(true);
  });

  it("deleting during the hold withdraws the memory completely", async () => {
    const { held, client, relay } = await setup();
    const m = await held.hold((await signed(client)).signed, NET);
    await held.remove(m.id);
    expect(await held.list()).toEqual([]);
    expect(await relay.store.has(m.id)).toBe(false);
  });

  it("keeps the memory held on network failures and marks plain refusals with the relay's code", async () => {
    const { held, client, base } = await setup(4);
    const m = await held.hold((await signed(client)).signed, NET);
    const offline = new RelayClient(base, async () => {
      throw new Error("offline");
    });
    const r = await held.publish(m.id, offline, { early: true });
    expect(r.state).toBe("held");
    expect((await held.get(m.id))!.result!.code).toBe("network");

    // A relay that requires more work than the memory carries refuses it for good.
    const strict = await testRelay({ minDifficulty: 20 });
    const strictClient = new RelayClient(strict.base, strict.fetchFn);
    const r2 = await held.publish(m.id, strictClient, { early: true });
    expect(r2.state).toBe("refused");
    expect(r2.result.code).toBe("difficulty_too_low");
  });

  it("classifies relay answers", () => {
    expect(outcomeOf({ ok: true, status: 202, code: "accepted", message: "" })).toBe("published");
    expect(outcomeOf({ ok: false, status: 503, code: "moderation_unavailable", message: "" })).toBe("held");
    expect(outcomeOf({ ok: false, status: 429, code: "rate_limited", message: "" })).toBe("held");
    expect(outcomeOf({ ok: false, status: 403, code: "illegal_content", message: "" })).toBe("refused");
  });

  it("holds only valid memories of the expected network", async () => {
    const { held, client } = await setup();
    const s = await signed(client);
    await expect(held.hold(s.signed, "humanity-other")).rejects.toThrow();
    const tampered = structuredClone(s.signed);
    tampered.event.body.content = "Changed after signing, so the signature no longer matches.";
    await expect(held.hold(tampered, NET)).rejects.toThrow(/does not verify/);
  });
});

describe("the writing form", () => {
  it("reports problems in plain codes", () => {
    const d = emptyDraft("en");
    expect(checkDraft(d, 2026)).toEqual(["too_short"]);
    expect(checkDraft({ ...d, content: "x".repeat(2001) }, 2026)).toEqual(["too_long"]);
    expect(checkDraft({ ...d, content: "A message that is long enough.", recipient: { type: "future_year", year: "2026" } }, 2026)).toEqual(["year_not_future"]);
    expect(checkDraft({ ...d, content: "A message that is long enough.", recipient: { type: "future_year", year: "20x6" } }, 2026)).toEqual(["year_invalid"]);
    expect(checkDraft({ ...d, content: "A message that is long enough.", identity: "pseudonym", name: "  " }, 2026)).toEqual(["name_required"]);
  });

  it("builds exactly the body that will be signed", () => {
    const b = memoryBody({ ...emptyDraft("ru"), content: "  Послание\r\nбудущему  ", identity: "pseudonym", name: " Starry   night ", recipient: { type: "future_year", year: "2100" }, note: "" });
    expect(b).toMatchObject({ language: "ru", content: "Послание\nбудущему", display_name: "Starry night", identity_type: "pseudonym", recipient: { type: "future_year", year: 2100 }, context_note: null, origin: null });
  });

  it("uses the relay's minimum proof of work within sane bounds", () => {
    expect(memoryDifficulty({ memory: 12 })).toBe(12);
    expect(memoryDifficulty({})).toBe(v2.RECOMMENDED_MEMORY_DIFFICULTY);
    expect(memoryDifficulty({ memory: -3 })).toBe(0);
  });
});
