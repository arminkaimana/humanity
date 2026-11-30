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
    const draft = { network: "humanity-test", kind: "memory" as const, body, difficulty: 8, createdAt: "2026-11-30T12:00:00Z", nonce: "00000000000000000000000000000000" };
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
