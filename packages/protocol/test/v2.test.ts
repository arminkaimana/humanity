import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { SEP_V2, canonicalize, deriveLineageTag, fromHex, testing, utf8 } from "../src/index.js";
import {
  claimedTimeAfterProof,
  computeEventId,
  createEvent,
  createEventAsync,
  interpretEvents,
  isSortedIdSet,
  leadingZeroBits,
  segmentOf,
  setRoot,
  timestampDigest,
  verifyArchiveV2,
  verifySignedEvent,
  verifyTimestampProofStructure,
  type Event,
} from "../src/v2/index.js";
import { verifyInclusion } from "../src/merkle.js";

const dir = join(__dirname, "../../../tests/protocol-vectors/v2");
const load = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

function readTree(base: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(base, p).split("\\").join("/"), new Uint8Array(readFileSync(p)));
    }
  };
  walk(base);
  return out;
}

describe("HMP 2 published vectors", () => {
  it("events", () => {
    const v = load("events.json");
    for (const c of v.valid) {
      const r = verifySignedEvent(c.signed);
      expect(r.ok, c.name).toBe(true);
      expect(r.id, c.name).toBe(c.id);
      expect(canonicalize(c.signed.event)).toBe(c.canonical);
    }
    for (const c of v.invalid) expect(verifySignedEvent(c.signed).ok, c.name).toBe(false);
    expect(verifySignedEvent(v.valid[0].signed, "humanity").ok).toBe(false);
  });
  it("agreement corpus", () => {
    for (const c of load("agreement.json").cases) expect(verifySignedEvent(c.signed).ok).toBe(c.valid);
  });
  it("proof of work and segments", () => {
    for (const c of load("pow.json").cases) expect(leadingZeroBits(c.id)).toBe(c.leading_zero_bits);
    for (const c of load("segments.json").cases) expect(segmentOf(c.id, c.bits)).toBe(c.segment);
  });
  it("sets", () => {
    const v = load("sets.json");
    for (const c of v.cases) {
      expect(setRoot(c.ids)).toBe(c.root);
      c.proofs.forEach((p: never, i: number) => expect(verifyInclusion(c.ids[i], p, c.root)).toBe(true));
    }
    for (const c of v.invalid_lists) expect(isSortedIdSet(c.ids), c.reason).toBe(false);
  });
  it("timestamps", () => {
    const v = load("timestamps.json");
    expect(timestampDigest(v.commitment)).toBe(v.digest);
    for (const p of v.valid_proofs) expect(verifyTimestampProofStructure(p)).toBe(v.digest);
    for (const c of v.invalid_proofs) expect(verifyTimestampProofStructure(c.proof), c.name).toBeNull();
  });
  it("lineage", async () => {
    for (const c of load("lineage.json").cases) expect(await deriveLineageTag(fromHex(c.secret_hex), c.network, c.iterations, SEP_V2.LINEAGE)).toBe(c.tag);
  });
  it("interpretation", () => {
    const v = load("interpretation.json");
    const events = new Map<string, Event>();
    for (const s of v.events) {
      const r = verifySignedEvent(s);
      expect(r.ok).toBe(true);
      if (r.ok) events.set(r.id, r.event);
    }
    expect(interpretEvents(events)).toEqual(v.expected);
  });
  it("archive and tampered archives", () => {
    const v = load("archive-report.json");
    const files = readTree(join(dir, "archive"));
    expect(verifyArchiveV2(files)).toEqual(v.report);
    for (const t of v.tampered) {
      const copy = new Map(files);
      if (t.content === null) copy.delete(t.path);
      else copy.set(t.path, utf8(t.content));
      if (t.add) copy.set(t.add.path, utf8(t.add.content));
      expect(verifyArchiveV2(copy).errors, t.name).toEqual(t.errors);
    }
  });
});

describe("HMP 2 behavior", () => {
  const key = testing.testKey("v2-unit");
  const body = {
    language: "en",
    display_name: null,
    identity_type: "anonymous",
    authorship: "human",
    assisted_by: null,
    origin: null,
    recipient: { type: "next_generation", year: null },
    category: "other",
    content: "A memory created inside a unit test, never published.",
    context_note: null,
    lineage: null,
  };
  it("mines to the requested difficulty", () => {
    const r = createEvent({ network: "humanity-test", kind: "memory", body, difficulty: 10 }, key.secretKey, key.publicKey);
    expect(leadingZeroBits(r.id)).toBeGreaterThanOrEqual(10);
    expect(verifySignedEvent(r.signed).ok).toBe(true);
    expect(computeEventId(r.signed.event)).toBe(r.id);
  });
  it("mines in chunks with the same result as createEvent", async () => {
    const draft = { network: "humanity-test", kind: "memory" as const, body, difficulty: 8, createdAt: "2026-11-30T12:00:00Z", nonce: "00000000000000000000000000000000", deterministic: true };
    let pauses = 0;
    const r = await createEventAsync(draft, key.secretKey, key.publicKey, { chunk: 16, pause: async () => void pauses++ });
    expect(r).toEqual(createEvent(draft, key.secretKey, key.publicKey));
    expect(verifySignedEvent(r.signed).ok).toBe(true);
    expect(pauses).toBeGreaterThan(0);
    await expect(createEventAsync({ ...draft, difficulty: 30 }, key.secretKey, key.publicKey, { chunk: 4, pause: async () => {}, signal: { aborted: true } })).rejects.toThrow("aborted");
  });
  it("never throws on hostile input", () => {
    for (const x of [null, 1, "x", [], {}, { event: {}, sig: "" }, { event: { body: [] }, sig: 1 }]) expect(verifySignedEvent(x).ok).toBe(false);
  });
  it("compares claimed and proven time with two hours of tolerance", () => {
    expect(claimedTimeAfterProof("2026-11-30T14:00:00Z", "2026-11-30T12:00:00Z")).toBe(false);
    expect(claimedTimeAfterProof("2026-11-30T14:00:01Z", "2026-11-30T12:00:00Z")).toBe(true);
  });
});

describe("messaging (messaging.json)", async () => {
  const v2 = await import("../src/v2/index.js");
  const m = load("messaging.json");
  it("derives Welcome mailboxes and expiry", () => {
    for (const c of m.welcome_mailbox) expect(v2.welcomeMailbox(fromHex(c.key_package_ref, 32))).toBe(c.mailbox);
    for (const c of m.expired) expect(v2.isExpired({ expires_at: c.expires_at }, new Date(v2.timestampSeconds(c.now) * 1000))).toBe(c.expired);
    expect(v2.isTransientKind("mls_message")).toBe(true);
    expect(v2.isTransientKind("letter")).toBe(false);
  });
});

describe("sealed letters (letters.json)", async () => {
  const v2 = await import("../src/v2/index.js");
  const { offlineTimeLock } = await import("../scripts/drand-tlock.js");
  const letters = load("letters.json");
  const events = new Map<string, any>(load("events.json").valid.map((c: any) => [c.id, c.signed.event]));
  const time = (t: any) => (t.time_key ? t.time_key : offlineTimeLock([t.beacon]));
  const opener = (o: any) => (o.code ? { code: o.code } : { secretKey: o.secret_key });

  it("derives keys, codes, rounds and padding", () => {
    for (const c of letters.letter_key) expect(Buffer.from(v2.deriveLetterKey(fromHex(c.k_r), fromHex(c.k_t))).toString("hex")).toBe(c.k);
    for (const c of letters.code_keys) expect(Buffer.from(v2.deriveCodeKey(c.code, fromHex(c.salt))).toString("hex")).toBe(c.key);
    for (const c of letters.codes) expect(v2.normalizeLetterCode(c.input)).toBe(c.normalized);
    for (const c of letters.rounds) expect(v2.timeOfRound(c.round)).toBe(c.time);
    for (const c of letters.round_at_or_after) expect(v2.roundAtOrAfter(new Date(c.time))).toBe(c.round);
    for (const c of letters.padding) expect(v2.padLetter(fromHex(c.data)).length).toBe(c.padded_length);
    for (const h of letters.unpad_invalid) expect(() => v2.unpadLetter(fromHex(h))).toThrow();
  });

  it("opens letters for their recipients only", async () => {
    for (const c of letters.opening) {
      const body = events.get(c.event_id).body;
      expect(await v2.openLetter(body, c.network, opener(c.opener), time(c.time))).toEqual(c.content);
    }
    for (const c of letters.not_opening) {
      const body = events.get(c.event_id).body;
      await expect(v2.openLetter(body, c.network, opener(c.opener), time(c.time))).rejects.toMatchObject({ code: c.error });
    }
  });

  it("refuses to open before the round is public", async () => {
    const future = [...events.values()].find((e) => e.kind === "letter" && e.body.open_after > "2030")!;
    await expect(v2.openLetter(future.body, "humanity-test", { secretKey: letters.keys.writer.secretKey }, offlineTimeLock([]))).rejects.toMatchObject({ code: "time_locked" });
  });

  it("seals a letter that verifies as an event", async () => {
    const anna = v2.letterKeyPair();
    const sealed = await v2.sealLetter({
      network: "humanity-test",
      content: { to: "Anna", from: null, body: "Hello.", language: "en", written_at: "2026-12-01T00:00:00Z" },
      openAfter: new Date("2040-01-01T00:00:00Z"),
      recipientKeys: [anna.publicKey],
      codes: 1,
      timeLock: offlineTimeLock([]),
    });
    const key = testing.testKey("letter-test");
    const ev = v2.createEvent({ network: "humanity-test", kind: "letter", body: sealed.body, createdAt: "2026-12-01T00:00:00Z" }, key.secretKey, key.publicKey);
    expect(v2.verifySignedEvent(ev.signed).ok).toBe(true);
    expect((await v2.openLetter(sealed.body, "humanity-test", { code: sealed.codes[0]! }, sealed.timeKey)).body).toBe("Hello.");
    await expect(v2.sealLetter({ network: "x-y", content: { to: "A", from: null, body: "x", language: "en", written_at: "2026-12-01T00:00:00Z" }, openAfter: new Date("2040-01-01T00:00:00Z"), recipientKeys: [], codes: 0, timeLock: offlineTimeLock([]) })).rejects.toMatchObject({ code: "invalid_content" });
  });
});
