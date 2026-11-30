import { describe, expect, it } from "vitest";
import {
  ChainVerifier,
  PROTOCOL,
  SEP,
  acceptTransition,
  buildAnchorCommitment,
  anchorInclusionProof,
  buildMessagePayload,
  canonicalize,
  computeBlockHash,
  computeMessageId,
  computeTransitionHash,
  countRecordSignatures,
  deriveLineageTag,
  familySecretToWords,
  fromBase64url,
  fromHex,
  inclusionPath,
  isTombstone,
  leafHash,
  makeTombstone,
  merkleRoot,
  normalizeUserText,
  parseFamilyKey,
  parseStrictJson,
  replayGovernance,
  sha256,
  signRecord,
  signTransition,
  toBase64url,
  toHex,
  utf8,
  validateMessagePayload,
  verifyBlockInAnchor,
  verifyInclusion,
  verifyMessageCertificate,
  verifySuppressionNotice,
  testing,
  type BlockEntry,
  type GovernanceTransition,
  type MessageCertificate,
  type SuppressionNotice,
} from "../src/index.js";

const { createTestNetwork, makeBlock, makeEntry, testDraft, testKey } = testing;

describe("canonical JSON (RFC 8785 integer profile)", () => {
  it("sorts keys by UTF-16 code units and escapes like RFC 8785", () => {
    expect(canonicalize({ b: 1, a: [true, null, "x"], "€": 0, "😀": 1, "\u0080": 2 })).toBe(
      '{"a":[true,null,"x"],"b":1,"\u0080":2,"€":0,"😀":1}',
    );
    expect(canonicalize("line\nbreak\u0001\"\\/")).toBe('"line\\nbreak\\u0001\\"\\\\/"');
  });
  it("rejects unsupported numbers and lone surrogates", () => {
    expect(() => canonicalize(1.5)).toThrow();
    expect(() => canonicalize(-0)).toThrow();
    expect(() => canonicalize(2 ** 53)).toThrow();
    expect(() => canonicalize("\ud800")).toThrow();
  });
  it("strict parser rejects duplicate keys, fractions, exponents and trailing data", () => {
    expect(() => parseStrictJson('{"a":1,"a":2}')).toThrow(/Duplicate/);
    expect(() => parseStrictJson('{"a":1.0}')).toThrow();
    expect(() => parseStrictJson('{"a":1e3}')).toThrow();
    expect(() => parseStrictJson('{"a":1} x')).toThrow();
    expect(() => parseStrictJson('"\\ud800"')).toThrow();
    expect(parseStrictJson(' {"z":[1,-2,"\\u00e9"],"__proto__":0} ')).toEqual(JSON.parse('{"z":[1,-2,"é"],"__proto__":0}'));
  });
  it("round-trips through parse and canonicalize", () => {
    const text = '{"b":"\\u0041","a":{"d":[],"c":{}}}';
    expect(canonicalize(parseStrictJson(text))).toBe('{"a":{"c":{},"d":[]},"b":"A"}');
  });
});

describe("encodings", () => {
  it("base64url round-trips and rejects non-canonical input", () => {
    for (let n = 0; n < 40; n++) {
      const bytes = sha256(utf8(String(n))).slice(0, n % 33);
      expect(fromBase64url(toBase64url(bytes))).toEqual(bytes);
    }
    expect(() => fromBase64url("AB==")).toThrow();
    expect(() => fromBase64url("AB")).toThrow(); // trailing bits set
    expect(() => fromHex("ABCD")).toThrow();
  });
});

/** Independent naive Merkle implementation used to cross-check the RFC 9162 code. */
function naiveRoot(leaves: Uint8Array[]): Uint8Array {
  if (leaves.length === 0) return sha256(new Uint8Array());
  if (leaves.length === 1) return leaves[0]!;
  let k = 1;
  while (k * 2 < leaves.length) k *= 2;
  const l = naiveRoot(leaves.slice(0, k));
  const r = naiveRoot(leaves.slice(k));
  const buf = new Uint8Array(65);
  buf[0] = 1;
  buf.set(l, 1);
  buf.set(r, 33);
  return sha256(buf);
}

describe("Merkle trees (RFC 9162)", () => {
  const ids = Array.from({ length: 37 }, (_, i) => toHex(sha256(utf8(`id-${i}`))));
  it("matches a naive implementation for every size", () => {
    for (let n = 0; n <= ids.length; n++) {
      expect(merkleRoot(ids.slice(0, n))).toBe(toHex(naiveRoot(ids.slice(0, n).map(leafHash))));
    }
  });
  it("produces verifiable inclusion proofs for every leaf of every size", () => {
    for (let n = 1; n <= ids.length; n++) {
      const set = ids.slice(0, n);
      const root = merkleRoot(set);
      for (let i = 0; i < n; i++) {
        const proof = { leaf_index: i, tree_size: n, path: inclusionPath(set, i) };
        expect(verifyInclusion(set[i]!, proof, root)).toBe(true);
        if (n > 1) expect(verifyInclusion(set[(i + 1) % n]!, proof, root)).toBe(false);
        expect(verifyInclusion(set[i]!, { ...proof, path: [...proof.path, root] }, root)).toBe(false);
      }
    }
  });
  it("rejects malformed proofs", () => {
    const root = merkleRoot(ids.slice(0, 4));
    expect(verifyInclusion(ids[0]!, { leaf_index: 4, tree_size: 4, path: [] }, root)).toBe(false);
    expect(verifyInclusion(ids[0]!, { leaf_index: -1, tree_size: 4, path: [] }, root)).toBe(false);
    expect(verifyInclusion(ids[0]!, { leaf_index: 0, tree_size: 4, path: ["zz"] }, root)).toBe(false);
  });
});

describe("message payloads", () => {
  const net = createTestNetwork();
  it("builds valid payloads and stable identifiers", () => {
    const p = buildMessagePayload(testDraft(net.networkId, 1));
    expect(validateMessagePayload(p)).toEqual({ ok: true });
    expect(computeMessageId(p)).toBe(computeMessageId(JSON.parse(JSON.stringify(p))));
    expect(computeMessageId(p)).toMatch(/^[0-9a-f]{64}$/);
  });
  it("supports international scripts", () => {
    const texts = [
      "Дорогие люди будущего! Берегите друг друга и нашу Землю.",
      "إلى أهل المستقبل: نتمنى لكم السلام والمعرفة والرحمة.",
      "致未来的人们：愿你们拥有和平、智慧与善良，记得我们。",
      "未来の人々へ。平和と知恵と優しさがありますように。",
      "미래의 사람들에게, 평화와 지혜가 함께하기를 바랍니다.",
      "To the future 🌍🕊️ with love from 2026 — é combining.",
    ];
    for (const content of texts) {
      const p = buildMessagePayload(testDraft(net.networkId, 2, { content }));
      expect(validateMessagePayload(p)).toEqual({ ok: true });
    }
  });
  it("normalizes input once and rejects invalid payloads", () => {
    expect(normalizeUserText("  é\r\nx  ")).toBe("é\nx");
    const p = buildMessagePayload(testDraft(net.networkId, 3));
    const bad = (patch: Record<string, unknown>) => validateMessagePayload({ ...p, ...patch });
    expect(bad({ content: "too short" }).ok).toBe(false);
    expect(bad({ content: "x".repeat(2001) }).ok).toBe(false);
    expect(bad({ content: "é not normalized but long enough text" }).ok).toBe(false);
    expect(bad({ content: "contains a null \u0000 character in the text" }).ok).toBe(false);
    expect(bad({ extra: 1 }).ok).toBe(false);
    expect(bad({ recipient: { type: "future_year", year: 2020 } }).ok).toBe(false);
    expect(bad({ recipient: { type: "all_future_generations", year: 3000 } }).ok).toBe(false);
    expect(bad({ author: { display_name: "X", identity_type: "anonymous", authorship: "human" } }).ok).toBe(false);
    expect(bad({ created_at: "2026-02-30T00:00:00Z" }).ok).toBe(false);
    expect(bad({ origin: { country: "ru", region: null } }).ok).toBe(false);
    expect(bad({ author_key: { algorithm: "ed25519", public_key: "A".repeat(43) } }).ok).toBe(false);
  });
});

function buildChain(net = createTestNetwork(), blocks = 3, perBlock = 5) {
  const state = { height: 0, previousHash: net.genesisHash, sequence: 0 };
  const author = testKey("author-1");
  const out = [];
  let n = 0;
  for (let b = 0; b < blocks; b++) {
    const entries: BlockEntry[] = [];
    for (let i = 0; i < perBlock; i++) {
      n++;
      const signed = n % 4 === 0;
      entries.push(makeEntry(net, testDraft(net.networkId, n, signed ? { authorPublicKey: author.publicKey } : {}), signed ? author.secretKey : undefined));
    }
    out.push(makeBlock(net, entries, state));
  }
  return { net, blocks: out, state };
}

describe("blocks and archive verification", () => {
  it("verifies a valid chain", () => {
    const { net, blocks } = buildChain();
    const v = new ChainVerifier(net.genesis);
    for (const b of blocks) expect(v.verifyNext(b).issues).toEqual([]);
    const report = v.finish();
    expect(report.ok).toBe(true);
    expect(report.messages).toBe(15);
  });

  const tamper = (mutate: (b: ReturnType<typeof buildChain>["blocks"]) => void) => {
    const chain = buildChain();
    mutate(chain.blocks);
    const v = new ChainVerifier(chain.net.genesis);
    for (const b of chain.blocks) v.verifyNext(b);
    return v.finish();
  };

  it("detects modified message bytes", () => {
    const r = tamper((b) => {
      (b[1]!.body.entries[2] as BlockEntry).payload.content += " (edited)";
    });
    expect(r.ok).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain("message_id_mismatch");
  });
  it("detects a reordered block body", () => {
    const r = tamper((b) => b[0]!.body.entries.reverse());
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["body_hash_mismatch", "merkle_root_mismatch"]));
  });
  it("detects missing witness quorum and forged publisher signature", () => {
    const r = tamper((b) => {
      b[0]!.certificate.witness_signatures = b[0]!.certificate.witness_signatures.slice(0, 2);
      b[1]!.certificate.publisher_signature = { ...b[1]!.certificate.publisher_signature, signature: b[2]!.certificate.publisher_signature.signature };
    });
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["witness_quorum", "publisher_signature"]));
  });
  it("counts duplicate witness signatures only once", () => {
    const r = tamper((b) => {
      const s = b[0]!.certificate.witness_signatures[0]!;
      b[0]!.certificate.witness_signatures = [s, s, s];
    });
    expect(r.issues.map((i) => i.code)).toContain("witness_quorum");
  });
  it("detects removed blocks and broken links", () => {
    const r = tamper((b) => b.splice(1, 1));
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["height_gap", "chain_break", "sequence_gap"]));
  });
  it("detects invalid author signatures and unauthorized moderation", () => {
    const r = tamper((b) => {
      const e = b[0]!.body.entries[3] as BlockEntry;
      e.author_signature = (b[1]!.body.entries[2] as BlockEntry).author_signature ?? e.author_signature;
      const other = createTestNetwork("humanity-test", 4, 3, "other");
      const fake = makeEntry(other, testDraft("humanity-test", 999));
      (b[2]!.body.entries[0] as BlockEntry).moderation = fake.moderation;
    });
    expect(r.issues.map((i) => i.code)).toEqual(expect.arrayContaining(["moderation_attestation"]));
  });
  it("still verifies history when content is redacted to tombstones", () => {
    const { net, blocks } = buildChain();
    const entry = blocks[1]!.body.entries[1] as BlockEntry;
    blocks[1]!.body.entries[1] = makeTombstone(entry, null);
    const v = new ChainVerifier(net.genesis);
    for (const b of blocks) v.verifyNext(b);
    const report = v.finish();
    expect(report.ok).toBe(true);
    expect(report.tombstones).toBe(1);
    expect(isTombstone(blocks[1]!.body.entries[1]!)).toBe(true);
  });
  it("rejects a forged tombstone digest", () => {
    const r = tamper((b) => {
      const entry = b[1]!.body.entries[1] as BlockEntry;
      b[1]!.body.entries[1] = { ...makeTombstone(entry, null), entry_digest: "0".repeat(64) };
    });
    expect(r.issues.map((i) => i.code)).toContain("body_hash_mismatch");
  });
});

describe("governance and publisher succession", () => {
  it("authorizes a new publisher without the old publisher key, and the chain continues", () => {
    const { net, blocks, state } = buildChain(createTestNetwork(), 2, 3);
    const newPublisher = testKey("successor-publisher");
    const t: GovernanceTransition = {
      protocol: PROTOCOL,
      version: 1,
      type: "governance_transition",
      network_id: net.networkId,
      from_epoch: 1,
      to_epoch: 2,
      previous_transition_hash: net.genesisHash,
      last_finalized_block_hash: state.previousHash,
      last_finalized_height: state.height,
      new_config: { ...net.epoch1, epoch: 2, publisher_key: newPublisher.publicKey },
      reason: "Publisher succession test",
      created_at: "2026-12-01T00:00:00Z",
    };
    const cert = {
      transition: t,
      witness_signatures: net.witnesses.slice(0, 3).map((w) => signTransition(w.secretKey, w.publicKey, t)),
      acceptance_signatures: [acceptTransition(newPublisher.secretKey, newPublisher.publicKey, t)],
    };
    const gov = replayGovernance(net.genesis, [cert]);
    expect(gov.epochs).toHaveLength(2);
    expect(computeTransitionHash(t)).toBe(gov.epochs[1]!.transition_hash);

    const next = makeBlock(net, [makeEntry(net, testDraft(net.networkId, 500))], state, { epoch: 2, publisher: newPublisher });
    const v = new ChainVerifier(net.genesis, [cert]);
    for (const b of [...blocks, next]) v.verifyNext(b);
    expect(v.finish().issues).toEqual([]);

    // The old publisher can no longer publish in epoch 2, and cannot keep publishing in epoch 1.
    const s2 = { ...state };
    s2.height = next.header.height - 1;
    s2.previousHash = next.header.previous_block_hash;
    s2.sequence = next.header.first_message_sequence - 1;
    const rogue = makeBlock(net, [makeEntry(net, testDraft(net.networkId, 501))], s2, { epoch: 1 });
    const v2 = new ChainVerifier(net.genesis, [cert]);
    for (const b of [...blocks, rogue]) v2.verifyNext(b);
    expect(v2.finish().issues.map((i) => i.code)).toEqual(expect.arrayContaining(["epoch_mismatch"]));
  });

  it("rejects transitions without quorum or without acceptance", () => {
    const net = createTestNetwork();
    const newcomer = testKey("new-witness");
    const t: GovernanceTransition = {
      protocol: PROTOCOL,
      version: 1,
      type: "governance_transition",
      network_id: net.networkId,
      from_epoch: 1,
      to_epoch: 2,
      previous_transition_hash: net.genesisHash,
      last_finalized_block_hash: net.genesisHash,
      last_finalized_height: 0,
      new_config: { ...net.epoch1, epoch: 2, witness_keys: [...net.epoch1.witness_keys.slice(1), newcomer.publicKey] },
      reason: "Witness rotation",
      created_at: "2026-12-01T00:00:00Z",
    };
    const sigs = net.witnesses.map((w) => signTransition(w.secretKey, w.publicKey, t));
    expect(() => replayGovernance(net.genesis, [{ transition: t, witness_signatures: sigs.slice(0, 2), acceptance_signatures: [acceptTransition(newcomer.secretKey, newcomer.publicKey, t)] }])).toThrow(/needs 3/);
    expect(() => replayGovernance(net.genesis, [{ transition: t, witness_signatures: sigs, acceptance_signatures: [] }])).toThrow(/acceptance/);
    expect(replayGovernance(net.genesis, [{ transition: t, witness_signatures: sigs, acceptance_signatures: [acceptTransition(newcomer.secretKey, newcomer.publicKey, t)] }]).epochs).toHaveLength(2);
  });
});

describe("message certificates", () => {
  it("verify offline and detect tampering", () => {
    const { net, blocks } = buildChain(createTestNetwork(), 1, 7);
    const b = blocks[0]!;
    const ids = b.body.entries.map((e) => e.message_id);
    const blockHash = computeBlockHash(b.header);
    const commitment = buildAnchorCommitment(net.networkId, "2026-11-29", [blockHash, toHex(sha256(utf8("other")))]);
    const cert: MessageCertificate = {
      protocol: PROTOCOL,
      version: 1,
      type: "message_certificate",
      network_id: net.networkId,
      genesis: net.genesis,
      governance_transitions: [],
      entry: b.body.entries[4] as BlockEntry,
      block_header: b.header,
      block_certificate: b.certificate,
      inclusion_proof: { leaf_index: 4, tree_size: ids.length, path: inclusionPath(ids, 4) },
      anchor: { commitment, inclusion_proof: anchorInclusionProof(commitment, blockHash), ots_proof: null, status: "pending" },
      verification_instructions: "test",
    };
    expect(verifyBlockInAnchor(commitment, blockHash, anchorInclusionProof(commitment, blockHash))).toBe(true);
    const ok = verifyMessageCertificate(cert, net.genesisHash);
    expect(ok.checks.filter((c) => !c.ok)).toEqual([]);
    expect(ok.ok).toBe(true);
    expect(verifyMessageCertificate(cert, "0".repeat(64)).ok).toBe(false);
    const tampered = structuredClone(cert);
    tampered.entry.payload.content = tampered.entry.payload.content!.replace("future", "past!!");
    expect(verifyMessageCertificate(tampered, net.genesisHash).ok).toBe(false);
  });
});

describe("lineage capsules", () => {
  it("encodes family keys as words and hex, and derives stable tags", async () => {
    const secret = fromHex("000102030405060708090a0b0c0d0e0f");
    const words = familySecretToWords(secret);
    expect(words.split(" ")).toHaveLength(12);
    expect(parseFamilyKey(words.toUpperCase())).toEqual(secret);
    expect(parseFamilyKey("0001-0203-0405-0607-0809-0a0b-0c0d-0e0f")).toEqual(secret);
    expect(() => parseFamilyKey("abandon abandon")).toThrow();
    const tag = await deriveLineageTag(secret, "humanity-test", 1000);
    expect(tag).toMatch(/^[0-9a-f]{64}$/);
    expect(await deriveLineageTag(secret, "humanity-test", 1000)).toBe(tag);
    expect(await deriveLineageTag(secret, "humanity-other", 1000)).not.toBe(tag);
  });
});

describe("suppression notices", () => {
  it("require authorized signers", () => {
    const net = createTestNetwork();
    const notice: SuppressionNotice = {
      protocol: PROTOCOL,
      version: 1,
      type: "suppression_notice",
      network_id: net.networkId,
      notice_id: "0123456789abcdef0123456789abcdef",
      message_id: "a".repeat(64),
      block_hash: "b".repeat(64),
      scope: "distribution",
      reason_code: "doxxing",
      legal_basis_reference: null,
      issued_at: "2026-12-01T00:00:00Z",
      epoch: 1,
    };
    const good = { record: notice, signatures: [signRecord(SEP.SUPPRESSION, notice, net.suppressor.secretKey, net.suppressor.publicKey)] };
    expect(verifySuppressionNotice(good, net.epoch1.suppression_signer_keys, 1)).toBe(true);
    const bad = { record: notice, signatures: [signRecord(SEP.SUPPRESSION, notice, net.curator.secretKey, net.curator.publicKey)] };
    expect(verifySuppressionNotice(bad, net.epoch1.suppression_signer_keys, 1)).toBe(false);
    expect(countRecordSignatures(SEP.COLLECTION, good, net.epoch1.suppression_signer_keys)).toBe(0);
  });
});
