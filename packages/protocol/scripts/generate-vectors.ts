/**
 * Generates deterministic HMP 2 test vectors into tests/protocol-vectors/v2/ (docs/specification/HMP-2.md Section 14).
 * The TypeScript implementation and verifiers/python/hmp2_verify.py must both reproduce every case.
 *
 * Run: pnpm vectors (from the repository root or this package)
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEP_V2, canonicalize, canonicalBytes, concatBytes, deriveLineageTag, fromBase64url, fromHex, keyIdOf, sha256, signDomain, verifyDomain, testing, toBase64url, toHex, utf8, type KeyPair } from "../src/index.js";
import { offlineTimeLock, QUICKNET_BEACON_1000000 } from "./drand-tlock.js";
import {
  EMPTY_SET_ROOT,
  LINEAGE_SCHEME_V2,
  archiveInfo,
  buildTimestampCommitment,
  computeEventId,
  createEvent,
  deriveCodeKey,
  deriveLetterKey,
  formatLetterCode,
  letterKeyPair,
  normalizeLetterCode,
  openLetter,
  padLetter,
  roundAtOrAfter,
  sealLetter,
  timeOfRound,
  unpadLetter,
  type LetterBody,
  welcomeMailbox,
  isExpired,
  timestampSeconds,
  type LetterContent,
  type TimeLock,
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

const { testKey, testEd25519Key } = testing;
/** Deterministic ML-DSA signing, so that regenerating the vectors gives the same bytes. */
const DET = { deterministic: true } as const;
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
  const r = createEvent<B>({ network: NET, kind, body, createdAt: "2026-11-30T12:00:00Z", nonce: nonce(), deterministic: true, ...opts }, key.secretKey, key.publicKey);
  const check = verifySignedEvent(r.signed);
  if (!check.ok) throw new Error(`generated ${kind} is invalid: ${JSON.stringify(check.issues)}`);
  return r;
}

/** Signs any value as an event, without validation and without mining. Used for invalid cases. */
function rawSign(key: KeyPair, event: unknown): SignedEvent {
  const id = computeEventId(event as Event);
  return { event: event as Event, sig: signDomain(key.secretKey, SEP_V2.EVENT_SIG, fromHex(id, 32), DET) };
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const COMPOSITE_MLDSA_SIG = 3309;
const COMPOSITE_MLDSA_PK = 1952;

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
add("routine key rotation", make(D, "key_rotation", { new_key: E.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(E.secretKey, D.publicKey, DET) }));
add(
  "compromise key rotation",
  make(G, "key_rotation", { new_key: F.publicKey, reason: "compromise", compromised_since: "2026-11-29T00:00:00Z", new_key_sig: signKeyLink(F.secretKey, G.publicKey, DET) }),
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
// Sealed letters (Section 4.8, HIP-0002). Randomness is a deterministic stream; the tlock ciphertexts, which tlock-js
// cannot make deterministic, are recorded once in scripts/recorded-timelocks.json and replayed.
const letterStream = (label: string) => {
  let i = 0;
  return (n: number) => {
    const out = new Uint8Array(n);
    for (let off = 0; off < n; off += 32) out.set(sha256(utf8(`HMP-TEST-LETTER:${label}:${i++}`)).subarray(0, Math.min(32, n - off)), off);
    return out;
  };
};
const recordedPath = join(dirname(fileURLToPath(import.meta.url)), "recorded-timelocks.json");
const recorded: Record<string, string> = existsSync(recordedPath) ? JSON.parse(readFileSync(recordedPath, "utf8")) : {};
const live = offlineTimeLock([QUICKNET_BEACON_1000000]);
const replayTimeLock: TimeLock = {
  async lock(round, key) {
    const k = `${round}:${toHex(key)}`;
    if (!recorded[k]) {
      recorded[k] = toBase64url(await live.lock(round, key));
      writeFileSync(recordedPath, JSON.stringify(recorded, null, 2) + "\n");
    }
    return fromBase64url(recorded[k]!);
  },
  unlock: (round, ct) => live.unlock(round, ct),
};
const letterKeys = { writer: letterKeyPair(sha256(utf8("HMP-TEST-LETTER-KEY:writer"))), anna: letterKeyPair(sha256(utf8("HMP-TEST-LETTER-KEY:anna"))) };
const letterContent: LetterContent = { to: "Anna", from: "Dad", body: "Happy birthday.\nThis letter waited for you since the day you were born.", language: "en", written_at: "2023-09-01T00:00:00Z" };
const sealedPast = await sealLetter({ network: NET, content: letterContent, openAfter: new Date("2023-09-27T08:29:24Z"), recipientKeys: [letterKeys.writer.publicKey, letterKeys.anna.publicKey], codes: 1, timeLock: replayTimeLock, random: letterStream("past") });
const sealedFuture = await sealLetter({
  network: NET,
  content: { to: "Тимур", from: null, body: "Открой это, когда тебе исполнится восемнадцать.", language: "ru", written_at: "2026-11-30T12:00:00Z" },
  openAfter: new Date("2044-06-01T09:00:00Z"),
  recipientKeys: [letterKeys.writer.publicKey],
  codes: 2,
  timeLock: replayTimeLock,
  random: letterStream("future"),
});
const L1 = testKey("v2-letter-1");
const L2 = testKey("v2-letter-2");
const letterPast = add("letter whose round is public, for two keys and a code", make(L1, "letter", sealedPast.body, { createdAt: "2023-09-01T00:00:00Z" }));
add("letter sealed until 2044 with a key and two codes", make(L2, "letter", sealedFuture.body));

// Transient messaging kinds (Sections 3.7, 4.9, 4.10, HIP-0003). Validity does not parse MLS, so the MLS bytes are a
// deterministic stream; the Welcome mailbox is derived from a stand-in KeyPackageRef.
const mlsBytes = letterStream("mls");
const M1 = testKey("v2-messaging-key");
// The author of an mls_message is a fresh Ed25519 key (HMP-2 Section 1.3, HIP-0004); every other author is composite.
const M2 = testEd25519Key("v2-message-1");
const keyPackageBody = {
  scheme: "hmp-mls-1",
  cipher_suite: 1,
  key_package: toBase64url(mlsBytes(310)),
  role: "person",
  relays: ["https://relay.example.org", "http://localhost:8870"],
  expires_at: "2027-02-28T12:00:00Z",
};
const keyPackageEvent = add("key package of a person, expiring after 90 days", make(M1, "key_package", keyPackageBody));
add("key package of a bot", make(M1, "key_package", { ...keyPackageBody, cipher_suite: 3, role: "bot", relays: ["https://relay.example.org"], expires_at: "2026-12-01T12:00:00Z" }));
const messageBody = { scheme: "hmp-mls-1", mailbox: welcomeMailbox(sha256(utf8("HMP-TEST-KEY-PACKAGE-REF"))), payload: toBase64url(mlsBytes(512)), part: null, expires_at: "2026-12-30T12:00:00Z" };
const messageEvent = add("MLS message to a Welcome mailbox, expiring after 30 days", make(M2, "mls_message", messageBody));
// A long MLS message in three parts (Section 4.10): part.of is the SHA-256 of the whole message.
const longMls = mlsBytes(16384 * 2 + 1000);
const longOf = toHex(sha256(longMls));
const M3 = testEd25519Key("v2-message-part");
const M4 = testEd25519Key("v2-message-part-2");
const partEvent = add(
  "second of three parts of a long MLS message",
  make(M3, "mls_message", { ...messageBody, payload: toBase64url(longMls.subarray(16384, 32768)), part: { of: longOf, index: 1, count: 3 } }),
);
add("last, shorter part of a long MLS message", make(testEd25519Key("v2-message-part-2"), "mls_message", { ...messageBody, payload: toBase64url(longMls.subarray(32768)), part: { of: longOf, index: 2, count: 3 } }));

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
const rotation = (newKey: KeyPair, extra: Record<string, unknown> = {}) => ({ new_key: newKey.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(newKey.secretKey, A.publicKey, DET), ...extra });
bad("rotation accepted by another key", (e) => {
  e.kind = "key_rotation";
  e.body = rotation(B, { new_key_sig: signKeyLink(C.secretKey, A.publicKey, DET) });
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
const letterBase = letterPast.signed.event as Event<LetterBody>;
const badLetter = (name: string, mutate: (e: Record<string, any>) => void) => {
  const e = clone(letterBase) as Record<string, any>;
  e.nonce = nonce();
  mutate(e);
  invalid.push({ name, signed: rawSign(L1, e) });
};
const futureRound = (sealedFuture.body as LetterBody).timelock;
const badTransient = (name: string, from: { signed: SignedEvent }, key: KeyPair, mutate: (e: Record<string, any>) => void) => {
  const e = clone(from.signed.event) as Record<string, any>;
  e.nonce = nonce();
  mutate(e);
  invalid.push({ name, signed: rawSign(key, e) });
};
badTransient("key package with prev", keyPackageEvent, M1, (e) => (e.prev = m1.id));
badTransient("key package with unknown scheme", keyPackageEvent, M1, (e) => (e.body.scheme = "hmp-mls-0"));
badTransient("key package cipher suite zero", keyPackageEvent, M1, (e) => (e.body.cipher_suite = 0));
badTransient("key package empty", keyPackageEvent, M1, (e) => (e.body.key_package = ""));
badTransient("key package over 16384 bytes", keyPackageEvent, M1, (e) => (e.body.key_package = toBase64url(new Uint8Array(16385))));
badTransient("key package with unknown role", keyPackageEvent, M1, (e) => (e.body.role = "admin"));
badTransient("key package without relays", keyPackageEvent, M1, (e) => (e.body.relays = []));
badTransient("key package with duplicate relays", keyPackageEvent, M1, (e) => (e.body.relays = ["https://relay.example.org", "https://relay.example.org"]));
badTransient("key package with a local relay on the public network", keyPackageEvent, M1, (e) => ((e.network = "humanity"), (e.body.relays = ["http://localhost:8870"])));
badTransient("key package expiring after 91 days", keyPackageEvent, M1, (e) => (e.body.expires_at = "2027-03-01T12:00:01Z"));
badTransient("key package expiring at creation", keyPackageEvent, M1, (e) => (e.body.expires_at = e.created_at));
badTransient("key package naming a person", keyPackageEvent, M1, (e) => (e.body.name = "Anna"));
badTransient("message with prev", messageEvent, M2, (e) => (e.prev = m1.id));
badTransient("message with uppercase mailbox", messageEvent, M2, (e) => (e.body.mailbox = e.body.mailbox.toUpperCase()));
badTransient("message with short mailbox", messageEvent, M2, (e) => (e.body.mailbox = e.body.mailbox.slice(0, 62)));
badTransient("message payload over 16384 bytes", messageEvent, M2, (e) => (e.body.payload = toBase64url(new Uint8Array(16385))));
badTransient("message without the part field", messageEvent, M2, (e) => delete e.body.part);
badTransient("message part with index equal to count", partEvent, M3, (e) => (e.body.part.index = 3));
badTransient("message part of a single part", partEvent, M3, (e) => (e.body.part = { of: e.body.part.of, index: 0, count: 1 }));
badTransient("message part of 65 parts", partEvent, M3, (e) => (e.body.part.count = 65));
badTransient("message part with an upper-case digest", partEvent, M3, (e) => (e.body.part.of = e.body.part.of.toUpperCase()));
badTransient("message part with an unknown field", partEvent, M3, (e) => (e.body.part.total = 3));
badTransient("message payload with padding characters", messageEvent, M2, (e) => (e.body.payload = e.body.payload + "=="));
badTransient("message expiring after 30 days", messageEvent, M2, (e) => (e.body.expires_at = "2026-12-30T12:00:01Z"));
badTransient("message expiring before creation", messageEvent, M2, (e) => (e.body.expires_at = "2026-11-30T11:59:59Z"));
badTransient("message naming its group", messageEvent, M2, (e) => (e.body.group = "family"));
badLetter("letter with prev", (e) => (e.prev = m1.id));
badLetter("letter with unknown scheme", (e) => (e.body.scheme = "hmp-letter-0"));
badLetter("letter with unknown beacon", (e) => (e.body.timelock.beacon = "drand-default"));
badLetter("letter with another chain hash", (e) => (e.body.timelock.chain_hash = "dbd506d6ef76e5f386f41c651dcb808c5bcbd75471cc4eafa3f4df7ad4e4c493"));
badLetter("letter open_after not the round time", (e) => (e.body.open_after = "2023-09-27T08:29:25Z"));
badLetter("letter opening before creation", (e) => (e.created_at = "2023-09-27T08:29:24Z"));
badLetter("letter round zero", (e) => (e.body.timelock.round = 0));
badLetter("letter time lock for another round", (e) => {
  e.body.timelock.round = futureRound.round;
  e.body.open_after = timeOfRound(futureRound.round);
});
badLetter("letter time lock not an age file", (e) => (e.body.timelock.ciphertext = toBase64url(utf8("not an age file"))));
badLetter("letter time lock with a longer key", (e) => (e.body.timelock.ciphertext = toBase64url(concatBytes(fromBase64url(e.body.timelock.ciphertext), new Uint8Array(1)))));
badLetter("letter without slots", (e) => (e.body.slots = []));
badLetter("letter with nine slots", (e) => (e.body.slots = Array.from({ length: 9 }, () => e.body.slots[0])));
badLetter("letter slot of unknown type", (e) => (e.body.slots[0].type = "phone"));
badLetter("letter key slot with short ciphertext", (e) => {
  const s = e.body.slots.find((x: any) => x.type === "key");
  s.enc = toBase64url(fromBase64url(s.enc).subarray(0, 1088));
});
badLetter("letter code slot with a short salt", (e) => {
  const s = e.body.slots.find((x: any) => x.type === "code");
  s.salt = toBase64url(fromBase64url(s.salt).subarray(0, 8));
});
badLetter("letter wrapped key of wrong length", (e) => (e.body.slots[0].wrapped = toBase64url(new Uint8Array(71))));
badLetter("letter key slot naming its recipient", (e) => {
  const s = e.body.slots.find((x: any) => x.type === "key");
  s.recipient = letterKeys.anna.publicKey.slice(0, 43);
});
badLetter("letter payload not a size class", (e) => (e.body.payload = toBase64url(concatBytes(fromBase64url(e.body.payload), new Uint8Array(1)))));
badLetter("letter payload with padding characters", (e) => (e.body.payload = e.body.payload + "=="));
// Envelope and signature failures.
invalid.push({ name: "signature by another key", signed: { event: base, sig: rawSign(B, base).sig } });
invalid.push({ name: "signature with the HMP 1 author separator", signed: { event: base, sig: signDomain(A.secretKey, "HMP:AUTHOR:1" as never, fromHex(m1.id, 32), DET) } });
// Composite signatures (HMP-2 Section 1.3, RFC 10073): both components must verify, in their order, strictly.
const baseId = computeEventId(base);
const baseSig = fromBase64url(valid[0]!.signed.sig);
const withSig = (bytes: Uint8Array) => ({ event: base, sig: toBase64url(bytes) });
invalid.push({ name: "signature with the retired separator HMP:EVENT_SIG:2", signed: { event: base, sig: signDomain(A.secretKey, "HMP:EVENT_SIG:2", fromHex(baseId, 32), DET) } });
{
  const b = baseSig.slice();
  b[100]! ^= 1;
  invalid.push({ name: "composite signature with a wrong ML-DSA component", signed: withSig(b) });
}
{
  const b = baseSig.slice();
  b[COMPOSITE_MLDSA_SIG + 10]! ^= 1;
  invalid.push({ name: "composite signature with a wrong Ed25519 component", signed: withSig(b) });
}
{
  // The Ed25519 component alone, verified as if the key were Ed25519, must not be accepted either.
  const b = concatBytes(baseSig.subarray(COMPOSITE_MLDSA_SIG), baseSig.subarray(0, COMPOSITE_MLDSA_SIG));
  invalid.push({ name: "composite signature with its components swapped", signed: withSig(b) });
}
{
  // S + L: the same Ed25519 signature in a non-canonical form, which strict verification rejects.
  const b = baseSig.slice();
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const sBytes = b.subarray(COMPOSITE_MLDSA_SIG + 32);
  let S = 0n;
  for (let i = 31; i >= 0; i--) S = (S << 8n) | BigInt(sBytes[i]!);
  let T = S + L;
  if (T < 2n ** 256n) {
    for (let i = 0; i < 32; i++) {
      sBytes[i] = Number(T & 0xffn);
      T >>= 8n;
    }
    invalid.push({ name: "composite signature with a non-canonical Ed25519 S", signed: withSig(b) });
  }
}
{
  // Hint bytes of the ML-DSA component out of range (FIPS 204 HintBitUnpack fails).
  const b = baseSig.slice();
  b[COMPOSITE_MLDSA_SIG - 6] = 255;
  invalid.push({ name: "composite signature with malformed ML-DSA hints", signed: withSig(b) });
}
{
  const ed = testEd25519Key("v2-ed25519-memory-author");
  const e = clone(base) as Record<string, any>;
  e.nonce = nonce();
  e.author = ed.publicKey;
  invalid.push({ name: "memory with an Ed25519 author key", signed: rawSign(ed, e) });
}
{
  const e = clone(messageEvent.signed.event) as Record<string, any>;
  e.nonce = nonce();
  e.author = A.publicKey;
  invalid.push({ name: "mls_message with a composite author key", signed: rawSign(A, e) });
}
{
  // A composite key whose Ed25519 component is the identity point (small order).
  const e = clone(base) as Record<string, any>;
  e.nonce = nonce();
  const pub = fromBase64url(A.publicKey);
  pub.set(fromHex("0100000000000000000000000000000000000000000000000000000000000000"), COMPOSITE_MLDSA_PK);
  e.author = toBase64url(pub);
  invalid.push({ name: "composite author key with a small-order Ed25519 component", signed: rawSign(A, e) });
}
invalid.push({ name: "extra envelope field", signed: { ...valid[0]!.signed, id: m1.id } });
invalid.push({ name: "event altered after signing", signed: { event: { ...base, created_at: "2026-11-30T12:00:01Z" }, sig: valid[0]!.signed.sig } });

for (const c of invalid) if (verifySignedEvent(c.signed).ok) throw new Error(`invalid case accepted: ${c.name}`);

// Composite and Ed25519 signatures on their own (HMP-2 Section 1.3), for implementations that check keys and signatures
// before events. Secret keys are included so that key derivation can be checked too.
{
  const CK = testKey("v2-composite");
  const EK = testEd25519Key("v2-ed25519");
  const sigCases: Record<string, unknown>[] = [];
  const sigCase = (name: string, key: KeyPair, separator: string, data: Uint8Array, signature: string, valid: boolean) =>
    sigCases.push({ name, public_key: key.publicKey, separator, data_hex: toHex(data), signature, valid });
  const d1 = sha256(utf8("HMP-TEST-EVENT"));
  const good = signDomain(CK.secretKey, SEP_V2.EVENT_SIG, d1, DET);
  sigCase("composite signature over an event identifier", CK, SEP_V2.EVENT_SIG, d1, good, true);
  sigCase("composite signature over a key identifier", CK, SEP_V2.KEY_LINK, fromHex(A.keyId, 32), signDomain(CK.secretKey, SEP_V2.KEY_LINK, fromHex(A.keyId, 32), DET), true);
  sigCase("composite signature over empty data", CK, SEP_V2.EVENT_SIG, new Uint8Array(0), signDomain(CK.secretKey, SEP_V2.EVENT_SIG, new Uint8Array(0), DET), true);
  sigCase("composite signature checked under another separator", CK, SEP_V2.KEY_LINK, d1, good, false);
  sigCase("composite signature checked under the retired separator", CK, "HMP:EVENT_SIG:2", d1, good, false);
  const g = fromBase64url(good);
  const flipped = (i: number) => {
    const b = g.slice();
    b[i]! ^= 1;
    return toBase64url(b);
  };
  sigCase("composite signature with a wrong ML-DSA component", CK, SEP_V2.EVENT_SIG, d1, flipped(0), false);
  sigCase("composite signature with a wrong ML-DSA hint", CK, SEP_V2.EVENT_SIG, d1, flipped(COMPOSITE_MLDSA_SIG - 1), false);
  sigCase("composite signature with a wrong Ed25519 component", CK, SEP_V2.EVENT_SIG, d1, flipped(COMPOSITE_MLDSA_SIG + 1), false);
  sigCase("composite signature with its components swapped", CK, SEP_V2.EVENT_SIG, d1, toBase64url(concatBytes(g.subarray(COMPOSITE_MLDSA_SIG), g.subarray(0, COMPOSITE_MLDSA_SIG))), false);
  sigCase("composite signature by another key", A, SEP_V2.EVENT_SIG, d1, good, false);
  const ed = signDomain(EK.secretKey, SEP_V2.EVENT_SIG, d1);
  sigCase("Ed25519 signature over an event identifier", EK, SEP_V2.EVENT_SIG, d1, ed, true);
  sigCase("Ed25519 signature under another separator", EK, SEP_V2.KEY_LINK, d1, ed, false);
  write("composite.json", {
    description:
      "Signatures of HMP-2 Section 1.3. A composite key is ML-DSA-65 + Ed25519 (RFC 10073 id-MLDSA65-Ed25519-SHA512): public key = ML-DSA-65 public key (1952 bytes) || Ed25519 public key (32), secret key = ML-DSA seed (32) || Ed25519 seed (32), signature = ML-DSA-65 signature (3309) || Ed25519 signature (64). The signed message is M = UTF8(separator) || 0x00 || data; M' = UTF8(\"CompositeAlgorithmSignatures2025\") || UTF8(\"COMPSIG-MLDSA65-Ed25519-SHA512\") || 0x00 || SHA512(M); the ML-DSA component signs M' with context \"COMPSIG-MLDSA65-Ed25519-SHA512\" and the Ed25519 component signs M' (strict verification). Both must verify. key_id = object hash of the public key bytes under HMP:KEY_ID:1.",
    keys: [
      { name: "composite", secret_key: CK.secretKey, public_key: CK.publicKey, key_id: CK.keyId },
      { name: "ed25519", secret_key: EK.secretKey, public_key: EK.publicKey, key_id: EK.keyId },
    ],
    cases: sigCases,
  });
  for (const c of sigCases as { public_key: string; separator: string; data_hex: string; signature: string; valid: boolean; name: string }[]) {
    if (verifyDomain(c.public_key, c.signature, c.separator, fromHex(c.data_hex)) !== c.valid) throw new Error(`composite case disagrees: ${c.name}`);
  }
}

write("events.json", {
  description:
    "HMP 2 signed events (HMP-2.md Sections 3-4). For each valid case, verification succeeds, event_id = object_hash(\"HMP:EVENT:2Q\", event) equals `id`, and `canonical` is JCS(event). Every invalid case must be rejected; each breaks one rule and is otherwise signed correctly.",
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
const keyOf = (pub: string) => [A, B, C, D, E, F, G, R, L1, L2, M1, M2, M3, M4].find((k) => k.publicKey === pub)!;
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
const rotAB = make(A, "key_rotation", { new_key: B.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(B.secretKey, A.publicKey, DET) }, at("2026-11-04T00:00:00Z"));
const retB = make(B, "retraction", { target: x2.id, reason: "mistake", note: "Written by my previous key." }, at("2026-11-05T00:00:00Z"));
const retC = make(C, "retraction", { target: x1.id, reason: "other", note: null }, at("2026-11-05T00:00:00Z"));
const retUnknown = make(C, "retraction", { target: "ab".repeat(32), reason: "author_withdrawal", note: null }, at("2026-11-05T00:00:00Z"));
const nextB = make(B, "memory", memory({ content: "Continuing my history with my new key." }), { ...at("2026-11-06T00:00:00Z"), prev: x3.id });
const foreign = make(C, "memory", memory({ content: "Pointing at someone else's memory as my previous." }), { ...at("2026-11-06T00:00:00Z"), prev: x1.id });
const dMem = make(D, "memory", memory({ content: "A memory by a key that will rotate twice." }), at("2026-11-01T00:00:00Z"));
const rotDE = make(D, "key_rotation", { new_key: E.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(E.secretKey, D.publicKey, DET) }, at("2026-11-07T00:00:00Z"));
const rotDF = make(D, "key_rotation", { new_key: F.publicKey, reason: "rotation", compromised_since: null, new_key_sig: signKeyLink(F.secretKey, D.publicKey, DET) }, at("2026-11-07T00:00:00Z"));
const retE = make(E, "retraction", { target: dMem.id, reason: "safety", note: null }, at("2026-11-08T00:00:00Z"));
const gBefore = make(G, "memory", memory({ content: "Written before the key was stolen." }), at("2026-11-20T00:00:00Z"));
const gAfter = make(G, "memory", memory({ content: "Written after the declared compromise time." }), at("2026-11-29T12:00:00Z"));
const rotG = make(G, "key_rotation", { new_key: F.publicKey, reason: "compromise", compromised_since: "2026-11-29T00:00:00Z", new_key_sig: signKeyLink(F.secretKey, G.publicKey, DET) }, at("2026-11-30T00:00:00Z"));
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

// ---------------------------------------------------------------------------
// Letters: key derivations, codes, rounds, padding and opening (Section 4.8)
const kr = fromHex("0101010101010101010101010101010101010101010101010101010101010101");
const kt = fromHex("0202020202020202020202020202020202020202020202020202020202020202");
const codeSalt = fromHex("000102030405060708090a0b0c0d0e0f");
const smallContent = canonicalBytes(letterContent);
const openedByKey = await openLetter(sealedPast.body, NET, { secretKey: letterKeys.anna.secretKey }, replayTimeLock);
const openedByCode = await openLetter(sealedFuture.body, NET, { code: formatLetterCode(sealedFuture.codes[1]!) }, sealedFuture.timeKey);
// Messaging: Welcome mailbox derivation and expiry spans (Sections 3.7, 4.10)
write("messaging.json", {
  description:
    "Transient messaging kinds (HMP-2.md Sections 3.7, 4.9, 4.10, HIP-0003). `welcome_mailbox` derives the mailbox of a KeyPackageRef. `expired` says whether a transient event's body has expired at a moment (a holder rule, not validity). The events themselves are in events.json.",
  welcome_mailbox: ["HMP-TEST-KEY-PACKAGE-REF", "another ref"].map((label) => {
    const ref = sha256(utf8(label));
    return { key_package_ref: toHex(ref), mailbox: welcomeMailbox(ref) };
  }),
  expired: [
    { expires_at: "2026-12-30T12:00:00Z", now: "2026-12-30T11:59:59Z", expired: false },
    { expires_at: "2026-12-30T12:00:00Z", now: "2026-12-30T12:00:00Z", expired: true },
    { expires_at: "0999-01-01T00:00:00Z", now: "2026-01-01T00:00:00Z", expired: true },
  ].map((c) => ({ ...c, expired: isExpired({ expires_at: c.expires_at }, new Date(timestampSeconds(c.now) * 1000)) })),
});

write("letters.json", {
  description:
    "Sealed letters (HMP-2.md Section 4.8). `letter_key`, `code_keys`, `codes`, `rounds` and `padding` are reproduced by every implementation. `opening` needs X-Wing, XChaCha20-Poly1305 and tlock and is reproduced where those are available. The letter events themselves are in events.json.",
  letter_key: [{ k_r: toHex(kr), k_t: toHex(kt), k: toHex(deriveLetterKey(kr, kt)) }],
  code_keys: [{ code: sealedPast.codes[0], salt: toHex(codeSalt), key: toHex(deriveCodeKey(sealedPast.codes[0]!, codeSalt)) }],
  codes: [
    { input: formatLetterCode(sealedPast.codes[0]!), normalized: sealedPast.codes[0] },
    { input: formatLetterCode(sealedPast.codes[0]!).toLowerCase().replace(/-/g, " "), normalized: sealedPast.codes[0] },
    { input: "oooo0-iiiil-11111-22222-33333-44444", normalized: normalizeLetterCode("oooo0-iiiil-11111-22222-33333-44444") },
    { input: "UUUUU-UUUUU-UUUUU-UUUUU-UUUUU-UUUUU", normalized: null },
    { input: "12345-12345-12345-12345-12345", normalized: null },
  ],
  rounds: [
    { round: 1, time: timeOfRound(1) },
    { round: 1000000, time: timeOfRound(1000000) },
    { round: futureRound.round, time: timeOfRound(futureRound.round) },
  ],
  round_at_or_after: ["2023-09-27T08:29:24Z", "2023-09-27T08:29:25Z", "2044-06-01T09:00:00Z", "2020-01-01T00:00:00Z"].map((t) => ({ time: t, round: roundAtOrAfter(new Date(t)) })),
  padding: [
    { data: toHex(smallContent), padded_length: padLetter(smallContent).length },
    { data: toHex(new Uint8Array(1023).fill(0x61)), padded_length: padLetter(new Uint8Array(1023)).length },
    { data: toHex(new Uint8Array(1024).fill(0x61)), padded_length: padLetter(new Uint8Array(1024)).length },
  ],
  unpad_invalid: [toHex(new Uint8Array(1024)), toHex(concatBytes(new Uint8Array([0x61, 0x80, 0x61]), new Uint8Array(1021)))],
  opening: [
    { event_id: letterPast.id, network: NET, opener: { secret_key: letterKeys.anna.secretKey }, time: { beacon: QUICKNET_BEACON_1000000 }, content: openedByKey },
    { event_id: valid.find((v) => v.name.startsWith("letter sealed until"))!.id, network: NET, opener: { code: formatLetterCode(sealedFuture.codes[1]!) }, time: { time_key: sealedFuture.timeKey }, content: openedByCode },
  ],
  not_opening: [
    { event_id: letterPast.id, network: NET, opener: { secret_key: letterKeys.writer.secretKey }, time: { time_key: toBase64url(kt) }, error: "damaged" },
    { event_id: letterPast.id, network: "humanity", opener: { secret_key: letterKeys.anna.secretKey }, time: { beacon: QUICKNET_BEACON_1000000 }, error: "damaged" },
    { event_id: letterPast.id, network: NET, opener: { code: formatLetterCode(sealedFuture.codes[0]!) }, time: { beacon: QUICKNET_BEACON_1000000 }, error: "not_recipient" },
    // The beacon of an earlier round does not unlock a letter sealed until a later one.
    { event_id: valid.find((v) => v.name.startsWith("letter sealed until"))!.id, network: NET, opener: { code: formatLetterCode(sealedFuture.codes[1]!) }, time: { beacon: QUICKNET_BEACON_1000000 }, error: "time_locked" },
  ],
  keys: { writer: letterKeys.writer, anna: letterKeys.anna },
});
if (unpadLetter(padLetter(smallContent)).length !== smallContent.length) throw new Error("padding round trip failed");

console.log(`HMP 2 vectors written to ${root}: ${valid.length} valid events, ${invalid.length} invalid, archive with ${files.size} files.`);
