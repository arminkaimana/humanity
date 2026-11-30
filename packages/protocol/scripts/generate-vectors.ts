/**
 * Generates deterministic HMP v1 protocol test vectors into tests/protocol-vectors/.
 * Every independent implementation (including verifiers/python) must reproduce them exactly.
 *
 * Run: pnpm vectors
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PROTOCOL,
  SEP,
  acceptTransition,
  anchorDigest,
  anchorInclusionProof,
  buildAnchorCommitment,
  buildMessagePayload,
  canonicalize,
  computeBlockHash,
  computeBodyHash,
  computeEntryDigest,
  computeGenesisHash,
  computeMessageId,
  computeTransitionHash,
  deriveLineageTag,
  deriveSealKey,
  openSealed,
  sealWithKey,
  sealedPlaintextBytes,
  familySecretToWords,
  fromHex,
  inclusionPath,
  makeTombstone,
  merkleRoot,
  signDomain,
  signEnrollment,
  signRecord,
  signTransition,
  toHex,
  utf8,
  sha256,
  testing,
  type BlockEntry,
  type GovernanceTransition,
  type GovernanceTransitionCertificate,
  type MessageCertificate,
  type SuppressionNotice,
} from "../src/index.js";

const { createTestNetwork, makeBlock, makeEntry, testDraft, testKey } = testing;
const root = join(dirname(fileURLToPath(import.meta.url)), "../../../tests/protocol-vectors");
mkdirSync(join(root, "archive"), { recursive: true });
const write = (name: string, value: unknown) => {
  const path = join(root, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(value, null, 2) + "\n");
};

// 1. Canonical JSON
const jcsCases: unknown[] = [
  { b: 2, a: 1 },
  { "€": "euro", "\r": "cr", "1": "one", "😀": "emoji", "\u0080": "c1", "ö": "o-umlaut" },
  { text: "quote \" backslash \\ slash / control \u0001\u001f tab \t newline \n" },
  { numbers: [0, 1, -1, 9007199254740991, -9007199254740991] },
  { nested: { z: [], y: {}, x: [null, true, false] } },
  "Привет, будущее",
];
write("jcs.json", {
  description: "RFC 8785 canonicalization, HMP integer profile. `input_json` is parsed with a strict parser, then canonicalized.",
  valid: jcsCases.map((v) => ({ input_json: JSON.stringify(v), canonical: canonicalize(v), canonical_utf8_hex: toHex(utf8(canonicalize(v))) })),
  invalid: [
    { input_json: '{"a":1,"a":2}', reason: "duplicate key" },
    { input_json: '{"a":1.5}', reason: "fraction" },
    { input_json: '{"a":1e2}', reason: "exponent" },
    { input_json: '{"a":9007199254740992}', reason: "integer out of range" },
    { input_json: '{"a":-0}', reason: "negative zero" },
    { input_json: '"\\ud800"', reason: "unpaired surrogate" },
    { input_json: '{"a":1} 1', reason: "trailing data" },
  ],
});

// 2. Domain-separated hashing and signatures
const sigKey = testKey("vectors:signature");
const sigData = utf8("Humanity Memory Protocol test data");
write("signatures.json", {
  description: "Ed25519 (RFC 8032) over UTF8(separator) || 0x00 || data. Keys are 32-byte seeds in base64url.",
  key_id_rule: "key_id = hex(SHA256(UTF8('HMP:KEY_ID:1') || 0x00 || public_key_bytes))",
  cases: [SEP.PUBLISHER_SIG, SEP.WITNESS_SIG, SEP.AUTHOR].map((sep) => ({
    secret_key: sigKey.secretKey,
    public_key: sigKey.publicKey,
    key_id: sigKey.keyId,
    separator: sep,
    data_hex: toHex(sigData),
    signature: signDomain(sigKey.secretKey, sep, sigData),
  })),
  separators: SEP,
});

// 3. Merkle trees
const leaves = Array.from({ length: 11 }, (_, i) => toHex(sha256(utf8(`leaf-${i}`))));
write("merkle.json", {
  description: "RFC 9162 tree. leaf = SHA256(0x00 || id_bytes), node = SHA256(0x01 || left || right). Empty tree = SHA256('').",
  cases: Array.from({ length: leaves.length + 1 }, (_, n) => ({
    ids: leaves.slice(0, n),
    root: merkleRoot(leaves.slice(0, n)),
    proofs: leaves.slice(0, n).map((_, i) => ({ leaf_index: i, tree_size: n, path: inclusionPath(leaves.slice(0, n), i) })),
  })),
});

// 4. Lineage
const familySecret = fromHex("00112233445566778899aabbccddeeff");
write("lineage.json", {
  description: "lineage_tag = hex(PBKDF2-HMAC-SHA256(secret, UTF8('HMP:LINEAGE:1') || 0x00 || UTF8(network_id), iterations, 32)). Words are BIP-39 English.",
  cases: [
    { secret_hex: toHex(familySecret), words: familySecretToWords(familySecret), network_id: "humanity-test", iterations: 1000, tag: await deriveLineageTag(familySecret, "humanity-test", 1000) },
    { secret_hex: toHex(familySecret), words: familySecretToWords(familySecret), network_id: "humanity-test", iterations: 600000, tag: await deriveLineageTag(familySecret, "humanity-test", 600000) },
  ],
});

// 5. Messages in many scripts
const net = createTestNetwork("humanity-test", 4, 3, "vectors");
const author = testKey("vectors:author");
const lineage = { scheme: "pbkdf2-sha256-v1" as const, iterations: 600000, tag: (await deriveLineageTag(familySecret, net.networkId)), public_label: "The Example family, Earth" };
const contents: [string, string][] = [
  ["en", "Dear humanity of the future, I hope you learned to cherish life, nature and one another."],
  ["ru", "Дорогие люди будущего! Я не знаю, каким стал ваш мир, но надеюсь, что вы научились беречь друг друга."],
  ["ar", "إلى أهل المستقبل: نتمنى لكم السلام والمعرفة والرحمة، وأن تتذكروا من سبقوكم."],
  ["zh", "致未来的人们：愿你们拥有和平、智慧与善良，也请记得我们曾经努力过。"],
  ["ja", "未来の人々へ。平和と知恵と優しさがありますように。私たちのことを覚えていてください。"],
  ["ko", "미래의 사람들에게, 평화와 지혜와 친절이 함께하기를 바랍니다. 우리를 기억해 주세요."],
  ["en", "Emoji and combining marks: 🌍🕊️👨‍👩‍👧 café (precomposed) and line\nbreaks\nkept."],
  ["he", "לאנשי העתיד: שמרו על כדור הארץ ועל אהבה בין בני האדם. ‏שלום‏ מ־2026."],
];
const entries: BlockEntry[] = contents.map(([language, content], i) =>
  makeEntry(
    net,
    testDraft(net.networkId, i + 1, {
      language,
      content,
      ...(i === 1 ? { identityType: "pseudonym" as const, displayName: "Хранитель", country: "RU", region: "Siberia" } : {}),
      ...(i === 2 ? { authorPublicKey: author.publicKey } : {}),
      ...(i === 3 ? { lineage, recipient: { type: "next_generation" as const } } : {}),
      ...(i === 5 ? { authorship: "transcribed" as const, assistedByPartnerKeyId: testKey("vectors:partner").keyId } : {}),
      ...(i === 4 ? { contextNote: "Written during the early years of widespread artificial intelligence.", recipient: { type: "all_future_generations" as const } } : {}),
    }),
    i === 2 ? author.secretKey : undefined,
  ),
);
// 5b. A sealed family message (Section 47): readable only with the family key.
const sealedDraft = testDraft(net.networkId, 9, { language: "ru", lineage, recipient: { type: "next_generation" as const }, category: "love_and_family" });
const sealKey = deriveSealKey(familySecret, net.networkId, sealedDraft.nonce!);
const sealedPlain = sealedPlaintextBytes("Моим правнукам: ваш прадед болел, но не сдавался. Вот что я хочу, чтобы вы знали о нашей семье.", "Private family note.");
const sealedIv = fromHex("0102030405060708090a0b0c");
const sealed = sealWithKey(sealKey, sealedPlain, sealedIv);
if (openSealed(sealKey, sealed).context_note !== "Private family note.") throw new Error("seal round trip failed");
entries.push(makeEntry(net, { ...sealedDraft, sealed }));
write("seal.json", {
  description:
    "seal_key = HKDF-SHA256(ikm = family secret, salt = UTF8('HMP:FAMILY_SEAL:1') || 0x00 || UTF8(network_id), info = payload nonce bytes, L = 32). plaintext = JCS({content, context_note}); ciphertext = AES-256-GCM(seal_key, iv, aad = empty) || tag, base64url.",
  cases: [
    {
      family_secret_hex: toHex(familySecret),
      network_id: net.networkId,
      payload_nonce: sealedDraft.nonce,
      seal_key_hex: toHex(sealKey),
      iv_hex: toHex(sealedIv),
      plaintext_utf8_hex: toHex(sealedPlain),
      sealed,
      message_id: computeMessageId(entries[8]!.payload),
    },
  ],
  wrong_key_hex: toHex(deriveSealKey(fromHex("ffeeddccbbaa99887766554433221100"), net.networkId, sealedDraft.nonce!)),
});

write("messages.json", {
  description: "message_id = hex(SHA256(UTF8('HMP:MESSAGE:1') || 0x00 || JCS(payload))); entry_digest uses 'HMP:ENTRY:1'.",
  cases: entries.map((e) => ({ payload: e.payload, canonical: canonicalize(e.payload), message_id: computeMessageId(e.payload), entry: e, entry_digest: computeEntryDigest(e) })),
  invalid_payloads: [
    { payload: { ...entries[0]!.payload, content: "short" }, reason: "content too short" },
    { payload: { ...entries[0]!.payload, content: "é is not NFC, so this payload must be rejected" }, reason: "not NFC" },
    { payload: { ...entries[0]!.payload, unexpected: true }, reason: "unknown field" },
    { payload: { ...entries[0]!.payload, recipient: { type: "future_year", year: 2000 } }, reason: "recipient year in the past" },
    { payload: { ...entries[0]!.payload, author: { ...entries[0]!.payload.author, authorship: "transcribed" } }, reason: "transcribed without assisted_by" },
    { payload: { ...entries[0]!.payload, assisted_by: { partner_key_id: "XYZ" } }, reason: "malformed assisted_by" },
    { payload: { ...entries[8]!.payload, content: "Sealed messages must not also carry public text." }, reason: "sealed message with public content" },
    { payload: { ...entries[8]!.payload, lineage: null }, reason: "sealed message without lineage" },
    { payload: { ...entries[8]!.payload, sealed: { ...entries[8]!.payload.sealed!, iv: "AAAA" } }, reason: "sealed iv of wrong length" },
    { payload: { ...entries[0]!.payload, content: null }, reason: "public message without content" },
  ],
});

// 6. A complete archive with governance succession and a redaction tombstone
const state = { height: 0, previousHash: net.genesisHash, sequence: 0 };
const b1 = makeBlock(net, entries.slice(0, 4), state, { createdAt: "2026-11-29T19:00:00Z" });
const b2 = makeBlock(net, entries.slice(4, 9), state, { createdAt: "2026-11-29T20:00:00Z" });
const successor = testKey("vectors:successor-publisher");
const transition: GovernanceTransition = {
  protocol: PROTOCOL,
  version: 1,
  type: "governance_transition",
  network_id: net.networkId,
  from_epoch: 1,
  to_epoch: 2,
  previous_transition_hash: net.genesisHash,
  last_finalized_block_hash: state.previousHash,
  last_finalized_height: state.height,
  new_config: { ...net.epoch1, epoch: 2, publisher_key: successor.publicKey },
  reason: "Publisher succession (test vector)",
  created_at: "2026-11-30T00:00:00Z",
};
const transitionCert: GovernanceTransitionCertificate = {
  transition,
  witness_signatures: net.witnesses.slice(1).map((w) => signTransition(w.secretKey, w.publicKey, transition)),
  acceptance_signatures: [acceptTransition(successor.secretKey, successor.publicKey, transition)],
};
const later = Array.from({ length: 3 }, (_, i) => makeEntry(net, testDraft(net.networkId, 100 + i, { createdAt: new Date(Date.UTC(2026, 10, 30, 1, 0, i)) })));
const b3 = makeBlock(net, later, state, { epoch: 2, publisher: successor, witnesses: net.witnesses.slice(0, 3), createdAt: "2026-11-30T02:00:00Z" });
const redactedB2 = structuredClone(b2);
redactedB2.body.entries[1] = makeTombstone(b2.body.entries[1] as BlockEntry, "0123456789abcdef0123456789abcdef");
write("archive/genesis.json", net.genesis);
write("archive/governance.json", [transitionCert]);
for (const [i, b] of [b1, b2, b3].entries()) write(`archive/blocks/${String(i + 1).padStart(12, "0")}.json`, b);
write("archive/redacted-block-000000000002.json", redactedB2);
write("archive/expected.json", {
  genesis_hash: net.genesisHash,
  transition_hash: computeTransitionHash(transition),
  head_height: 3,
  head_hash: computeBlockHash(b3.header),
  messages: 12,
  block_hashes: [b1, b2, b3].map((b) => computeBlockHash(b.header)),
  body_hashes: [b1, b2, b3].map((b) => computeBodyHash(b.body.entries.map((e) => computeEntryDigest(e as BlockEntry)))),
  trusted_public_keys: { publisher_epoch1: net.publisher.publicKey, publisher_epoch2: successor.publicKey },
});

// 7. Tampered archives with the failure code each verifier must report
const tampers: { name: string; block: number; mutate: (b: typeof b1) => void; expect: string }[] = [
  { name: "modified-content", block: 1, mutate: (b) => void ((b.body.entries[0] as BlockEntry).payload.content += "!"), expect: "message_id_mismatch" },
  { name: "reordered-body", block: 1, mutate: (b) => void b.body.entries.reverse(), expect: "body_hash_mismatch" },
  { name: "missing-quorum", block: 2, mutate: (b) => void (b.certificate.witness_signatures = b.certificate.witness_signatures.slice(0, 2)), expect: "witness_quorum" },
  { name: "wrong-previous-hash", block: 2, mutate: (b) => void (b.header.previous_block_hash = "0".repeat(64)), expect: "chain_break" },
];
write(
  "archive/tampered.json",
  tampers.map((t) => {
    const blocks = structuredClone([b1, b2, b3]);
    t.mutate(blocks[t.block - 1]!);
    return { name: t.name, blocks, expect_issue_code: t.expect, expect_at_height: t.block };
  }),
);

// 8. Message certificate
const ids = b1.body.entries.map((e) => e.message_id);
const h1 = computeBlockHash(b1.header);
const commitment = buildAnchorCommitment(net.networkId, "2026-11-29", [h1, computeBlockHash(b2.header)]);
const cert: MessageCertificate = {
  protocol: PROTOCOL,
  version: 1,
  type: "message_certificate",
  network_id: net.networkId,
  genesis: net.genesis,
  governance_transitions: [],
  entry: b1.body.entries[2] as BlockEntry,
  block_header: b1.header,
  block_certificate: b1.certificate,
  inclusion_proof: { leaf_index: 2, tree_size: ids.length, path: inclusionPath(ids, 2) },
  anchor: { commitment, inclusion_proof: anchorInclusionProof(commitment, h1), ots_proof: null, status: "not_submitted" },
  verification_instructions: "See docs/protocol/PROTOCOL.md, Section 'Message certificates'.",
};
write("certificate.json", { certificate: cert, trusted_genesis_hash: net.genesisHash, anchor_digest: anchorDigest(commitment) });

// 9. Suppression notice
const notice: SuppressionNotice = {
  protocol: PROTOCOL,
  version: 1,
  type: "suppression_notice",
  network_id: net.networkId,
  notice_id: "0123456789abcdef0123456789abcdef",
  message_id: b2.body.entries[1]!.message_id,
  block_hash: computeBlockHash(b2.header),
  scope: "distribution",
  reason_code: "test_vector",
  legal_basis_reference: null,
  issued_at: "2026-12-01T00:00:00Z",
  epoch: 2,
};
write("suppression.json", { notice: { record: notice, signatures: [signRecord(SEP.SUPPRESSION, notice, net.suppressor.secretKey, net.suppressor.publicKey)] }, signer_keys: [net.suppressor.publicKey], threshold: 1 });
const retraction = {
  protocol: PROTOCOL,
  version: 1 as const,
  type: "suppression_retraction" as const,
  network_id: net.networkId,
  notice_id: notice.notice_id,
  reason_code: "issued_in_error",
  issued_at: "2026-12-02T00:00:00Z",
  epoch: 2,
};
const compromise = {
  protocol: PROTOCOL,
  version: 1 as const,
  type: "key_compromise_notice" as const,
  network_id: net.networkId,
  key_id: net.curator.keyId,
  role: "curator" as const,
  compromised_since: "2026-12-01T00:00:00Z",
  issued_at: "2026-12-03T00:00:00Z",
  epoch: 2,
};
write("records.json", {
  description: "Suppression retraction (HMP:SUPPRESSION_RETRACTION:1, signer threshold) and key compromise notice (HMP:KEY_COMPROMISE:1, witness quorum).",
  retraction: { record: retraction, signatures: [signRecord(SEP.SUPPRESSION_RETRACTION, retraction, net.suppressor.secretKey, net.suppressor.publicKey)] },
  retraction_signer_keys: [net.suppressor.publicKey],
  retraction_threshold: 1,
  key_compromise: { record: compromise, signatures: net.witnesses.slice(0, 3).map((w) => signRecord(SEP.KEY_COMPROMISE, compromise, w.secretKey, w.publicKey)) },
  witness_keys: net.witnesses.map((w) => w.publicKey),
  witness_quorum: 3,
});

// Participant enrollment records (Section 49): self-signed, one signature by the record's own key.
const candidateKey = testKey("vectors:witness-candidate");
const guardianKey = testKey("vectors:guardian");
const candidacy = {
  protocol: PROTOCOL,
  version: 1 as const,
  type: "witness_candidacy" as const,
  network_id: net.networkId,
  public_key: candidateKey.publicKey,
  endpoint: "https://witness.example.org",
  operator: { name: "Example University Library", organization_type: "library_or_archive" as const, jurisdiction: "NL", infrastructure_provider: "On-premises" },
  fingerprint_urls: ["https://library.example.org/humanity-witness", "https://git.example.net/library/humanity-witness-key"],
  contact: "https://library.example.org/contact",
  conflicts: "none",
  status: "active" as const,
  created_at: "2026-12-01T00:00:00Z",
};
const announcement = {
  protocol: PROTOCOL,
  version: 1 as const,
  type: "guardian_announcement" as const,
  network_id: net.networkId,
  public_key: guardianKey.publicKey,
  kind: "full" as const,
  endpoint: "https://mirror.example.net/humanity",
  label: "Example mirror",
  region: "Europe",
  status: "active" as const,
  created_at: "2026-12-01T00:00:00Z",
};
const availability = {
  protocol: PROTOCOL,
  version: 1 as const,
  type: "availability_receipt" as const,
  network_id: net.networkId,
  public_key: guardianKey.publicKey,
  head_height: 0,
  head_hash: computeGenesisHash(net.genesis),
  complete: true,
  checked_at: "2026-12-01T01:00:00Z",
};
const signedCandidacy = signEnrollment(candidacy, candidateKey.secretKey);
const signedAnnouncement = signEnrollment(announcement, guardianKey.secretKey);
const signedAvailability = signEnrollment(availability, guardianKey.secretKey);
const resign = <T extends { public_key: string }>(r: T, k = candidateKey) => signEnrollment(r as never, k.secretKey);
write("enrollment.json", {
  description:
    "Participant enrollment records (PROTOCOL.md Section 8.1): witness_candidacy and guardian_announcement are signed with HMP:ENROLLMENT:1, availability_receipt with HMP:AVAILABILITY:1, each by the record's own public_key over JCS(record). Every invalid case must be rejected.",
  network_id: net.networkId,
  valid: [
    { name: "witness candidacy", key_id: candidateKey.keyId, signed: signedCandidacy },
    { name: "guardian announcement", key_id: guardianKey.keyId, signed: signedAnnouncement },
    { name: "availability receipt", key_id: guardianKey.keyId, signed: signedAvailability },
    { name: "offline guardian without endpoint", key_id: guardianKey.keyId, signed: signEnrollment({ ...announcement, kind: "offline" as const, endpoint: null, label: null, region: null }, guardianKey.secretKey) },
    { name: "withdrawn candidacy with localhost endpoint", key_id: candidateKey.keyId, signed: resign({ ...candidacy, endpoint: "http://127.0.0.1:8811", status: "withdrawn" as const, operator: { ...candidacy.operator, name: null }, contact: null, fingerprint_urls: [] }) },
  ],
  invalid: [
    { name: "tampered field", signed: { record: { ...candidacy, endpoint: "https://evil.example.com" }, signatures: signedCandidacy.signatures } },
    { name: "signature by another key", signed: { record: candidacy, signatures: resign({ ...candidacy }, guardianKey).signatures } },
    { name: "receipt signed with the enrollment separator", signed: { record: availability, signatures: [{ key_id: guardianKey.keyId, signature: signDomain(guardianKey.secretKey, SEP.ENROLLMENT, utf8(canonicalize(availability))) }] } },
    { name: "two signatures", signed: { record: candidacy, signatures: [...signedCandidacy.signatures, ...signedCandidacy.signatures] } },
    { name: "plain http endpoint", signed: resign({ ...candidacy, endpoint: "http://witness.example.org" }) },
    { name: "endpoint with query", signed: resign({ ...candidacy, endpoint: "https://witness.example.org/?x=1" }) },
    { name: "lower-case jurisdiction", signed: resign({ ...candidacy, operator: { ...candidacy.operator, jurisdiction: "nl" } }) },
    { name: "unknown organization type", signed: resign({ ...candidacy, operator: { ...candidacy.operator, organization_type: "government" } }) },
    { name: "unknown field", signed: resign({ ...candidacy, extra: true }) },
    { name: "six fingerprint URLs", signed: resign({ ...candidacy, fingerprint_urls: [1, 2, 3, 4, 5, 6].map((i) => `https://f${i}.example.org`) }) },
    { name: "empty conflicts declaration", signed: resign({ ...candidacy, conflicts: "" }) },
    { name: "offline guardian with endpoint", signed: signEnrollment({ ...announcement, kind: "offline" as const }, guardianKey.secretKey) },
    { name: "negative head height", signed: signEnrollment({ ...availability, head_height: -1 }, guardianKey.secretKey) },
    { name: "invalid timestamp", signed: signEnrollment({ ...announcement, created_at: "2026-12-01 00:00:00" }, guardianKey.secretKey) },
  ],
});
write("genesis-hash.txt", computeGenesisHash(net.genesis));
console.log(`Vectors written to ${root}`);
