/**
 * Generates deterministic HMP 2 test vectors into tests/protocol-vectors/v2/ (docs/specification/HMP-2.md Section 14).
 * The TypeScript implementation and verifiers/python/hmp2_verify.py must both reproduce every case.
 *
 * Run: pnpm vectors (from the repository root or this package)
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEP_V2, canonicalize, canonicalBytes, deriveLineageTag, fromHex, keyIdOf, signDomain, testing, toHex, utf8, type KeyPair } from "../src/index.js";
import {
  EMPTY_SET_ROOT,
  LINEAGE_SCHEME_V2,
  archiveInfo,
  buildTimestampCommitment,
  computeEventId,
  createEvent,
  eventPath,
  formatIdList,
  leadingZeroBits,
  manifestListPath,
  segmentOf,
  setInclusionProof,
  setRoot,
  signKeyLink,
  timestampDigest,
  tombstonePath,
  toIdSet,
  verifyArchiveV2,
  verifySignedEvent,
  type Event,
  type EventDraft,
  type EventKind,
  type MemoryBody,
  type SignedEvent,
} from "../src/v2/index.js";

const { testKey } = testing;
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../tests/protocol-vectors/v2");
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const write = (name: string, value: unknown) => {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
};

const NET = "humanity-test";
const A = testKey("v2-author-a");
const B = testKey("v2-author-b");
const C = testKey("v2-author-c");
const D = testKey("v2-author-d");
const E = testKey("v2-author-e");
const F = testKey("v2-author-f");
const G = testKey("v2-author-g");
const R = testKey("v2-relay");
let counter = 0;
/** Deterministic starting nonce per event. */
const nonce = () => toHex(utf8(`v2-nonce-${String(counter++).padStart(6, "0")}`)).slice(0, 32).padEnd(32, "0");

function make<B>(key: KeyPair, kind: EventKind, body: B, opts: Partial<EventDraft<B>> = {}): { id: string; signed: SignedEvent<B> } {
  const r = createEvent<B>({ network: NET, kind, body, createdAt: "2026-11-30T12:00:00Z", nonce: nonce(), ...opts }, key.secretKey, key.publicKey);
  const check = verifySignedEvent(r.signed);
  if (!check.ok) throw new Error(`generated ${kind} is invalid: ${JSON.stringify(check.issues)}`);
  return r;
}

/** Signs any value as an event, without validation and without mining. Used for invalid cases. */
function rawSign(key: KeyPair, event: unknown): SignedEvent {
  const id = computeEventId(event as Event);
  return { event: event as Event, sig: signDomain(key.secretKey, SEP_V2.EVENT_SIG, fromHex(id, 32)) };
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

const memory = (overrides: Partial<MemoryBody> = {}): MemoryBody => ({
  language: "en",
  display_name: null,
  identity_type: "anonymous",
  authorship: "human",
  assisted_by: null,
  origin: null,
  recipient: { type: "next_generation", year: null },
  category: "hopes_for_the_future",
  content: "I hope you still know how to sit together and listen to each other.",
  context_note: null,
  lineage: null,
  ...overrides,
});

// ---------------------------------------------------------------------------
// Lineage (Section 4.1)
const familySecret = fromHex("000102030405060708090a0b0c0d0e0f");
const lineageTag = await deriveLineageTag(familySecret, NET, 600000, SEP_V2.LINEAGE);
const lineageTagPublic = await deriveLineageTag(familySecret, "humanity", 600000, SEP_V2.LINEAGE);
write("lineage.json", {
  description: "lineage_tag = HEX(PBKDF2-HMAC-SHA256(family_secret, UTF8(\"HMP:LINEAGE:2\") || 0x00 || UTF8(network), 600000, 32)).",
  cases: [
    { secret_hex: toHex(familySecret), network: NET, iterations: 600000, tag: lineageTag },
    { secret_hex: toHex(familySecret), network: "humanity", iterations: 600000, tag: lineageTagPublic },
  ],
});

// ---------------------------------------------------------------------------
// Valid events (Sections 3 and 4)
const valid: { name: string; signed: SignedEvent; id: string }[] = [];
const add = (name: string, r: { id: string; signed: SignedEvent<unknown> }) => {
  valid.push({ name, signed: r.signed as SignedEvent, id: r.id });
  return r;
};

const m1 = add("anonymous memory", make(A, "memory", memory()));
add(
  "pseudonymous memory to a future year with origin, context note, lineage and difficulty 12",
  make(
    B,
    "memory",
    memory({
      display_name: "Grandmother Ana",
      identity_type: "pseudonym",
      origin: { country: "PT", region: "Alentejo" },
      recipient: { type: "future_year", year: 2100 },
      category: "love_and_family",
      content: "When you read this, the cork oaks I planted will be old.\nTake care of them, and of each other.",
      context_note: "Written on my 80th birthday.",
      lineage: { scheme: LINEAGE_SCHEME_V2, iterations: 600000, tag: lineageTag, public_label: "The Silva family" },
    }),
    { difficulty: 12 },
  ),
);
add(
  "transcribed memory in Russian with assisted_by",
  make(
    C,
    "memory",
    memory({
      language: "ru",
      display_name: "Иван",
      identity_type: "self_declared_name",
      authorship: "transcribed",
      assisted_by: R.publicKey,
      origin: { country: null, region: "Сибирь" },
      recipient: { type: "all_future_generations", year: null },
      category: "life_lessons",
      content: "Берегите тех, кто рядом. Всё остальное можно построить заново.",
    }),
  ),
);
add("retraction", make(A, "retraction", { target: m1.id, reason: "author_withdrawal", note: null }));
add("routine key rotation", make(D, "key_rotation", { new_key: E.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(E.secretKey, D.publicKey) }));
add(
  "compromise key rotation",
  make(G, "key_rotation", { new_key: F.publicKey, reason: "compromise", compromised_since: "2026-11-29T00:00:00Z", new_key_sig: signKeyLink(F.secretKey, G.publicKey) }),
);
add(
  "manifest of an empty set",
  make(R, "manifest", { label: null, scope: { kinds: ["memory"], segment_bits: 0, segment: 0 }, count: 0, merkle_root: EMPTY_SET_ROOT, as_of: "2026-11-30T12:00:00Z" }),
);
const someIds = toIdSet([m1.id, valid[1]!.id, valid[2]!.id]);
add(
  "manifest of a segment",
  make(R, "manifest", { label: "Relay copy", scope: { kinds: ["memory", "retraction"], segment_bits: 2, segment: 1 }, count: someIds.length, merkle_root: setRoot(someIds), as_of: "2026-11-30T12:00:00Z" }),
);
add("attestation", make(R, "attestation", { subject: m1.id, claim: "verified" }));
add(
  "filter list",
  make(R, "filter_list", {
    label: "Relay policy list",
    policy: "Events this relay does not serve.\nOne line per reason code.",
    entries: toIdSet([m1.id, valid[2]!.id]).map((id, i) => ({ id, reason: i === 0 ? "spam" : "author_request" })),
    replaces: null,
  }),
);
add(
  "peer hint on a test network with a local endpoint",
  make(R, "peer_hint", { roles: ["guardian", "relay"], endpoints: ["http://localhost:8850", "https://relay.example.org/hmp"], segments: { segment_bits: 4, segments: [0, 3, 15] }, label: "Test relay", region: "Europe", status: "active" }),
);
add(
  "peer hint on the public network",
  make(R, "peer_hint", { roles: ["witness"], endpoints: ["https://witness.example.net"], segments: null, label: null, region: null, status: "active" }, { network: "humanity" }),
);
add("memory with prev", make(A, "memory", memory({ content: "A second memory from the same key, linked to the first." }), { prev: m1.id }));

// ---------------------------------------------------------------------------
// Invalid events: each breaks exactly one rule and is otherwise correctly signed.
const base = valid[0]!.signed.event as Event<MemoryBody>;
const invalid: { name: string; signed: unknown }[] = [];
const bad = (name: string, mutate: (e: Record<string, any>) => void, key: KeyPair = A) => {
  const e = clone(base) as Record<string, any>;
  e.nonce = nonce();
  mutate(e);
  invalid.push({ name, signed: rawSign(key, e) });
};
bad("unknown field", (e) => (e.extra = 1));
bad("missing field", (e) => delete e.prev);
bad("version 1", (e) => (e.version = 1));
bad("protocol lower case", (e) => (e.protocol = "hmp"));
bad("network with upper case", (e) => (e.network = "Humanity"));
bad("unknown kind", (e) => (e.kind = "message"));
bad("author not a key", (e) => (e.author = "AAAA"));
bad("impossible date", (e) => (e.created_at = "2026-02-30T12:00:00Z"));
bad("timestamp with fraction", (e) => (e.created_at = "2026-11-30T12:00:00.000Z"));
bad("nonce in upper case", (e) => (e.nonce = e.nonce.toUpperCase().replace(/^./, "A")));
bad("difficulty above 64", (e) => (e.difficulty = 65));
bad("difficulty not met", (e) => (e.difficulty = 40));
bad("prev not an identifier", (e) => (e.prev = "abc"));
bad("content too short", (e) => (e.body.content = "Too short."));
bad("content not NFC", (e) => (e.body.content = "Café is where we met, every morning of our lives."));
bad("content with a control character", (e) => (e.body.content = "Line one\u0007 and the rest of a long enough message."));
bad("content with surrounding whitespace", (e) => (e.body.content = " I hope you still know how to sit together. "));
bad("anonymous memory with display name", (e) => (e.body.display_name = "Someone"));
bad("pseudonym without display name", (e) => (e.body.identity_type = "pseudonym"));
bad("future year not after creation", (e) => (e.body.recipient = { type: "future_year", year: 2026 }));
bad("year for next generation", (e) => (e.body.recipient = { type: "next_generation", year: 2100 }));
bad("transcribed without assisted_by", (e) => (e.body.authorship = "transcribed"));
bad("empty origin object", (e) => (e.body.origin = { country: null, region: null }));
bad("lower-case country", (e) => (e.body.origin = { country: "pt", region: null }));
bad("unknown category", (e) => (e.body.category = "news"));
bad("bad language tag", (e) => (e.body.language = "english"));
bad("HMP 1 lineage scheme", (e) => (e.body.lineage = { scheme: "pbkdf2-sha256-v1", iterations: 600000, tag: lineageTag, public_label: null }));
bad("unknown body field", (e) => (e.body.sealed = null));
bad("retraction with unknown reason", (e) => {
  e.kind = "retraction";
  e.body = { target: m1.id, reason: "regret", note: null };
});
const rotation = (newKey: KeyPair, extra: Record<string, unknown> = {}) => ({ new_key: newKey.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(newKey.secretKey, A.publicKey), ...extra });
bad("rotation accepted by another key", (e) => {
  e.kind = "key_rotation";
  e.body = rotation(B, { new_key_sig: signKeyLink(C.secretKey, A.publicKey) });
});
bad("rotation to the same key", (e) => {
  e.kind = "key_rotation";
  e.body = rotation(A);
});
bad("compromise without time", (e) => {
  e.kind = "key_rotation";
  e.body = rotation(B, { reason: "compromise" });
});
bad("routine rotation with compromise time", (e) => {
  e.kind = "key_rotation";
  e.body = rotation(B, { compromised_since: "2026-11-29T00:00:00Z" });
});
const manifestBody = { label: null, scope: { kinds: ["memory"], segment_bits: 0, segment: 0 }, count: 0, merkle_root: EMPTY_SET_ROOT, as_of: "2026-11-30T12:00:00Z" };
bad("empty manifest with a non-empty root", (e) => {
  e.kind = "manifest";
  e.body = { ...manifestBody, merkle_root: m1.id };
});
bad("manifest kinds not sorted", (e) => {
  e.kind = "manifest";
  e.body = { ...manifestBody, scope: { kinds: ["retraction", "memory"], segment_bits: 0, segment: 0 } };
});
bad("manifest segment out of range", (e) => {
  e.kind = "manifest";
  e.body = { ...manifestBody, scope: { kinds: ["memory"], segment_bits: 2, segment: 4 } };
});
bad("attestation with unknown claim", (e) => {
  e.kind = "attestation";
  e.body = { subject: m1.id, claim: "approved" };
});
const [i1, i2] = toIdSet([m1.id, valid[2]!.id]) as [string, string];
bad("filter list entries not sorted", (e) => {
  e.kind = "filter_list";
  e.body = { label: "List", policy: "Policy.", entries: [ { id: i2, reason: "spam" }, { id: i1, reason: "spam" } ], replaces: null };
});
bad("filter list duplicate entry", (e) => {
  e.kind = "filter_list";
  e.body = { label: "List", policy: "Policy.", entries: [ { id: i1, reason: "spam" }, { id: i1, reason: "other" } ], replaces: null };
});
const hint = { roles: ["relay"], endpoints: ["https://relay.example.org"], segments: null, label: null, region: null, status: "active" };
bad("local endpoint on the public network", (e) => {
  e.network = "humanity";
  e.kind = "peer_hint";
  e.body = { ...hint, endpoints: ["http://localhost:8850"] };
});
bad("endpoint with a query", (e) => {
  e.kind = "peer_hint";
  e.body = { ...hint, endpoints: ["https://relay.example.org/?a=1"] };
});
bad("peer roles not sorted", (e) => {
  e.kind = "peer_hint";
  e.body = { ...hint, roles: ["relay", "guardian"] };
});
bad("peer segments out of range", (e) => {
  e.kind = "peer_hint";
  e.body = { ...hint, segments: { segment_bits: 1, segments: [2] } };
});
// Envelope and signature failures.
invalid.push({ name: "signature by another key", signed: { event: base, sig: rawSign(B, base).sig } });
invalid.push({ name: "signature with the HMP 1 author separator", signed: { event: base, sig: signDomain(A.secretKey, "HMP:AUTHOR:1" as never, fromHex(m1.id, 32)) } });
invalid.push({ name: "extra envelope field", signed: { ...valid[0]!.signed, id: m1.id } });
invalid.push({ name: "event altered after signing", signed: { event: { ...base, created_at: "2026-11-30T12:00:01Z" }, sig: valid[0]!.signed.sig } });

for (const c of invalid) if (verifySignedEvent(c.signed).ok) throw new Error(`invalid case accepted: ${c.name}`);

write("events.json", {
  description:
    "HMP 2 signed events (HMP-2.md Sections 3-4). For each valid case, verification succeeds, event_id = object_hash(\"HMP:EVENT:2\", event) equals `id`, and `canonical` is JCS(event). Every invalid case must be rejected; each breaks one rule and is otherwise signed correctly.",
  valid: valid.map((v) => ({ ...v, canonical: canonicalize(v.signed.event) })),
  invalid,
});

// ---------------------------------------------------------------------------
// Cross-implementation agreement: deterministic single-leaf mutations of valid events, re-signed by the author.
// Both implementations must reach the same verdict for every case.
let seed = 0x9e3779b9;
const rand = (n: number) => {
  seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0;
  return seed % n;
};
const replacements: unknown[] = [null, "", 0, -1, 1, 64, 65, 9007199254740991, true, [], {}, "x", "HMP", "humanity", "memory", "a".repeat(64), "A".repeat(43), "2026-11-30T12:00:00Z", "2101-01-01T00:00:00Z", " padded ", "line\nbreak", "e\u0301", "\u0007", "😀".repeat(30)];
const leaves = (v: unknown, path: (string | number)[] = []): (string | number)[][] =>
  typeof v === "object" && v !== null ? Object.entries(v).flatMap(([k, x]) => [[...path, Array.isArray(v) ? Number(k) : k], ...leaves(x, [...path, Array.isArray(v) ? Number(k) : k])]) : [];
const keyOf = (pub: string) => [A, B, C, D, E, F, G, R].find((k) => k.publicKey === pub)!;
const fuzzCases: { signed: SignedEvent; valid: boolean }[] = [];
for (let round = 0; round < 40; round++) {
  for (const v of valid) {
    const e = clone(v.signed.event) as Record<string, any>;
    const paths = leaves(e).filter((p) => p[0] !== "author");
    const path = paths[rand(paths.length)]!;
    let target: any = e;
    for (const k of path.slice(0, -1)) target = target[k];
    const last = path[path.length - 1]!;
    if (rand(5) === 0 && !Array.isArray(target)) delete target[last];
    else target[last] = clone(replacements[rand(replacements.length)]);
    const signed = rawSign(keyOf(v.signed.event.author), e);
    fuzzCases.push({ signed, valid: verifySignedEvent(signed).ok });
  }
}
write("agreement.json", {
  description: "Deterministic mutations of valid events, each re-signed by its author. `valid` is the verdict both implementations must reach.",
  cases: fuzzCases,
});

// ---------------------------------------------------------------------------
// Proof of work and segments (Sections 3.4, 6)
const powIds = [
  "0000000000000000000000000000000000000000000000000000000000000000",
  "8000000000000000000000000000000000000000000000000000000000000000",
  "0f00000000000000000000000000000000000000000000000000000000000000",
  "00000100000000000000000000000000000000000000000000000000000000ff",
  "0001ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  ...valid.map((v) => v.id),
];
write("pow.json", { description: "Leading zero bits of an identifier, most significant bit of the first byte first.", cases: powIds.map((id) => ({ id, leading_zero_bits: leadingZeroBits(id) })) });
write("segments.json", {
  description: "segment(id, bits) = first `bits` bits of SHA256(\"HMP:SEGMENT:2\" || 0x00 || id_bytes) as an unsigned integer; 0 when bits = 0.",
  cases: valid.flatMap((v) => [0, 1, 2, 8, 13, 16].map((bits) => ({ id: v.id, bits, segment: segmentOf(v.id, bits) }))),
});

// ---------------------------------------------------------------------------
// Sets and timestamps (Sections 4.4, 5, 7)
const allIds = toIdSet(valid.map((v) => v.id));
const setCases = [[], [allIds[0]!], allIds.slice(0, 2), allIds.slice(0, 5), allIds].map((ids) => ({
  ids,
  root: setRoot(ids),
  proofs: ids.map((id) => setInclusionProof(ids, id)),
}));
write("sets.json", {
  description: "Merkle root of a set: RFC 9162 over identifiers in ascending byte order. Invalid lists are not sorted, contain duplicates or are not lowercase hex.",
  cases: setCases,
  invalid_lists: [
    { ids: [allIds[1], allIds[0]], reason: "not sorted" },
    { ids: [allIds[0], allIds[0]], reason: "duplicate" },
    { ids: [allIds[0]!.toUpperCase()], reason: "upper case" },
  ],
});

const tsIds = allIds.slice(0, 7);
const commitment = buildTimestampCommitment(NET, tsIds);
const fakeOts = Buffer.from("not a real OpenTimestamps proof").toString("base64");
const proofFor = (id: string) => ({ protocol: "HMP", version: 2, type: "timestamp_proof", id, commitment, inclusion_proof: setInclusionProof(tsIds, id), ots: fakeOts });
const p3 = proofFor(tsIds[3]!);
write("timestamps.json", {
  description:
    "timestamp_digest = SHA256(\"HMP:TIMESTAMP:2\" || 0x00 || JCS(commitment)). A proof's HMP part is valid when the inclusion proof places `id` under commitment.merkle_root with tree_size = count; the `ots` field here is a placeholder and is not an OpenTimestamps proof.",
  commitment,
  ids: tsIds,
  digest: timestampDigest(commitment),
  valid_proofs: tsIds.map(proofFor),
  invalid_proofs: [
    { name: "wrong tree size", proof: { ...p3, inclusion_proof: { ...p3.inclusion_proof, tree_size: 8 } } },
    { name: "identifier not in the set", proof: { ...p3, id: allIds[allIds.length - 1] } },
    { name: "altered path", proof: { ...p3, inclusion_proof: { ...p3.inclusion_proof, path: [m1.id, ...p3.inclusion_proof.path.slice(1)] } } },
    { name: "commitment with count 0", proof: { ...p3, commitment: { ...commitment, count: 0 } } },
    { name: "missing ots", proof: { ...p3, ots: "" } },
    { name: "unknown field", proof: { ...p3, bitcoin_block: 1 } },
  ],
});

// ---------------------------------------------------------------------------
// Interpretation (Sections 3.5, 4.2, 4.3)
counter = 1000;
const at = (t: string) => ({ createdAt: t });
const x1 = make(A, "memory", memory({ content: "First memory in the interpretation scenario." }), at("2026-11-01T00:00:00Z"));
const x2 = make(A, "memory", memory({ content: "Second memory, following the first one." }), { ...at("2026-11-02T00:00:00Z"), prev: x1.id });
const x3 = make(A, "memory", memory({ content: "A third memory that also follows the first: a fork." }), { ...at("2026-11-03T00:00:00Z"), prev: x1.id });
const rotAB = make(A, "key_rotation", { new_key: B.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(B.secretKey, A.publicKey) }, at("2026-11-04T00:00:00Z"));
const retB = make(B, "retraction", { target: x2.id, reason: "mistake", note: "Written by my previous key." }, at("2026-11-05T00:00:00Z"));
const retC = make(C, "retraction", { target: x1.id, reason: "other", note: null }, at("2026-11-05T00:00:00Z"));
const retUnknown = make(C, "retraction", { target: "ab".repeat(32), reason: "author_withdrawal", note: null }, at("2026-11-05T00:00:00Z"));
const nextB = make(B, "memory", memory({ content: "Continuing my history with my new key." }), { ...at("2026-11-06T00:00:00Z"), prev: x3.id });
const foreign = make(C, "memory", memory({ content: "Pointing at someone else's memory as my previous." }), { ...at("2026-11-06T00:00:00Z"), prev: x1.id });
const dMem = make(D, "memory", memory({ content: "A memory by a key that will rotate twice." }), at("2026-11-01T00:00:00Z"));
const rotDE = make(D, "key_rotation", { new_key: E.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(E.secretKey, D.publicKey) }, at("2026-11-07T00:00:00Z"));
const rotDF = make(D, "key_rotation", { new_key: F.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(F.secretKey, D.publicKey) }, at("2026-11-07T00:00:00Z"));
const retE = make(E, "retraction", { target: dMem.id, reason: "safety", note: null }, at("2026-11-08T00:00:00Z"));
const gBefore = make(G, "memory", memory({ content: "Written before the key was stolen." }), at("2026-11-20T00:00:00Z"));
const gAfter = make(G, "memory", memory({ content: "Written after the declared compromise time." }), at("2026-11-29T12:00:00Z"));
const rotG = make(G, "key_rotation", { new_key: F.publicKey, reason: "compromise", compromised_since: "2026-11-29T00:00:00Z", new_key_sig: signKeyLink(F.secretKey, G.publicKey) }, at("2026-11-30T00:00:00Z"));
const scenario = [x1, x2, x3, rotAB, retB, retC, retUnknown, nextB, foreign, dMem, rotDE, rotDF, retE, gBefore, gAfter, rotG];

// ---------------------------------------------------------------------------
// Archive (Section 9)
const files = new Map<string, Uint8Array>();
const put = (path: string, bytes: Uint8Array) => files.set(path, bytes);
put("hmp-archive.json", canonicalBytes(archiveInfo(NET)));
for (const r of scenario) put(eventPath(r.id), canonicalBytes(r.signed));
const memIds = toIdSet(scenario.filter((r) => r.signed.event.kind === "memory").map((r) => r.id));
const removed = x2.id;
files.delete(eventPath(removed));
put(tombstonePath(removed), canonicalBytes({ id: removed, reason: "retracted", by: retB.id }));
const missingId = "cd".repeat(32);
const listed = toIdSet([...memIds, missingId]);
const archiveManifest = make(R, "manifest", { label: "Scenario memories", scope: { kinds: ["memory"], segment_bits: 0, segment: 0 }, count: listed.length, merkle_root: setRoot(listed), as_of: "2026-11-30T12:00:00Z" }, at("2026-11-30T12:00:00Z"));
put(eventPath(archiveManifest.id), canonicalBytes(archiveManifest.signed));
put(manifestListPath(archiveManifest.id), utf8(formatIdList(listed)));
const archiveTs = buildTimestampCommitment(NET, memIds);
put(`timestamps/${archiveTs.merkle_root}.json`, canonicalBytes(archiveTs));
put(`timestamps/${archiveTs.merkle_root}.ids`, utf8(formatIdList(memIds)));
put("README.txt", utf8("Files outside the layout are ignored by verifiers.\n"));

const archiveDir = join(root, "archive");
for (const [path, bytes] of files) {
  mkdirSync(dirname(join(archiveDir, path)), { recursive: true });
  writeFileSync(join(archiveDir, path), bytes);
}
const report = verifyArchiveV2(files);
if (!report.ok) throw new Error(`generated archive does not verify: ${JSON.stringify(report.errors)}`);

const scenarioEvents = new Map<string, Event>(scenario.map((r) => [r.id, r.signed.event as Event]));
const { interpretEvents } = await import("../src/v2/interpret.js");
write("interpretation.json", {
  description: "Readers' interpretation of related events (HMP-2.md Sections 3.5, 4.2, 4.3). `expected` is the result for the full set of `events`.",
  events: scenario.map((r) => r.signed),
  expected: interpretEvents(scenarioEvents),
  keys: { A: A.publicKey, B: B.publicKey, C: C.publicKey, D: D.publicKey, E: E.publicKey, F: F.publicKey, G: G.publicKey, key_id_A: keyIdOf(A.publicKey) },
});
write("archive-report.json", {
  description:
    "Expected report of verifying the `archive` directory. The `tampered` cases modify one file of the archive (path -> new UTF-8 content, or null to delete) and list the expected errors.",
  report,
  tampered: [
    { name: "event file re-encoded with whitespace", path: eventPath(x1.id), content: JSON.stringify(x1.signed, null, 1), errors: [{ path: eventPath(x1.id), code: "not_canonical" }] },
    { name: "event stored under another identifier", path: eventPath(x1.id), content: null, add: { path: `events/${x3.id.slice(0, 2)}/${x3.id.slice(0, 63)}0.json`, content: canonicalize(x3.signed) }, errors: [{ path: `events/${x3.id.slice(0, 2)}/${x3.id.slice(0, 63)}0.json`, code: "id_mismatch" }] },
    { name: "manifest list with a removed line", path: manifestListPath(archiveManifest.id), content: formatIdList(listed.slice(1)), errors: [{ path: manifestListPath(archiveManifest.id), code: "manifest_count_mismatch" }, { path: manifestListPath(archiveManifest.id), code: "manifest_root_mismatch" }] },
    { name: "manifest list unsorted", path: manifestListPath(archiveManifest.id), content: formatIdList([...listed].reverse()), errors: [{ path: manifestListPath(archiveManifest.id), code: "manifest_unsorted" }] },
    { name: "manifest event missing", path: eventPath(archiveManifest.id), content: null, errors: [{ path: manifestListPath(archiveManifest.id), code: "manifest_missing" }] },
    { name: "event signature altered", path: eventPath(x1.id), content: canonicalize({ ...x1.signed, sig: x3.signed.sig }), errors: [{ path: eventPath(x1.id), code: "signature" }] },
    { name: "archive info missing", path: "hmp-archive.json", content: null, errors: [{ path: "hmp-archive.json", code: "archive_info_missing" }] },
    { name: "timestamp list altered", path: `timestamps/${archiveTs.merkle_root}.ids`, content: formatIdList(memIds.slice(1)), errors: [{ path: `timestamps/${archiveTs.merkle_root}.ids`, code: "timestamp_inclusion" }] },
    { name: "tombstone with unknown reason", path: tombstonePath(removed), content: canonicalize({ id: removed, reason: "deleted", by: null }), errors: [{ path: tombstonePath(removed), code: "tombstone_invalid" }] },
  ],
});

console.log(`HMP 2 vectors written to ${root}: ${valid.length} valid events, ${invalid.length} invalid, archive with ${files.size} files.`);
