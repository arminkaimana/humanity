import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ChainVerifier,
  canonicalize,
  computeMessageId,
  deriveLineageTag,
  deriveSealKey,
  fromHex,
  openSealed,
  sealWithKey,
  toHex,
  merkleRoot,
  parseStrictJson,
  utf8,
  validateMessagePayload,
  verifyDomain,
  verifyInclusion,
  verifyMessageCertificate,
  verifySuppressionNotice,
  verifySuppressionRetraction,
  verifyKeyCompromiseNotice,
  verifyEnrollment,
  type ArchiveBlock,
} from "../src/index.js";

const dir = join(__dirname, "../../../tests/protocol-vectors");
const load = (name: string) => JSON.parse(readFileSync(join(dir, name), "utf8"));

describe("published protocol vectors", () => {
  it("canonical JSON", () => {
    const v = load("jcs.json");
    for (const c of v.valid) expect(canonicalize(parseStrictJson(c.input_json))).toBe(c.canonical);
    for (const c of v.invalid) expect(() => canonicalize(parseStrictJson(c.input_json)), c.reason).toThrow();
  });
  it("signatures", () => {
    for (const c of load("signatures.json").cases) expect(verifyDomain(c.public_key, c.signature, c.separator, fromHex(c.data_hex))).toBe(true);
  });
  it("merkle", () => {
    for (const c of load("merkle.json").cases) {
      expect(merkleRoot(c.ids)).toBe(c.root);
      c.proofs.forEach((p: { leaf_index: number; tree_size: number; path: string[] }, i: number) => expect(verifyInclusion(c.ids[i], p, c.root)).toBe(true));
    }
  });
  it("lineage", async () => {
    for (const c of load("lineage.json").cases) expect(await deriveLineageTag(fromHex(c.secret_hex), c.network_id, c.iterations)).toBe(c.tag);
  });
  it("messages", () => {
    const v = load("messages.json");
    for (const c of v.cases) {
      expect(validateMessagePayload(c.payload)).toEqual({ ok: true });
      expect(canonicalize(c.payload)).toBe(c.canonical);
      expect(computeMessageId(c.payload)).toBe(c.message_id);
      expect(utf8(c.canonical).length).toBeGreaterThan(0);
    }
    for (const c of v.invalid_payloads) expect(validateMessagePayload(c.payload).ok, c.reason).toBe(false);
  });
  it("archive, governance succession, tombstones and tampering", () => {
    const genesis = load("archive/genesis.json");
    const governance = load("archive/governance.json");
    const expected = load("archive/expected.json");
    const blocks: ArchiveBlock[] = readdirSync(join(dir, "archive/blocks")).sort().map((f) => load(`archive/blocks/${f}`));
    const v = new ChainVerifier(genesis, governance);
    for (const b of blocks) v.verifyNext(b);
    const report = v.finish();
    expect(report.issues).toEqual([]);
    expect(report.head_hash).toBe(expected.head_hash);
    expect(report.messages).toBe(expected.messages);

    const redacted = [blocks[0]!, load("archive/redacted-block-000000000002.json"), blocks[2]!];
    const v2 = new ChainVerifier(genesis, governance);
    for (const b of redacted) v2.verifyNext(b);
    expect(v2.finish().ok).toBe(true);

    for (const t of load("archive/tampered.json")) {
      const vt = new ChainVerifier(genesis, governance);
      for (const b of t.blocks) vt.verifyNext(b);
      const r = vt.finish();
      expect(r.ok, t.name).toBe(false);
      expect(r.issues.some((i) => i.code === t.expect_issue_code && i.height === t.expect_at_height), t.name).toBe(true);
    }
  });
  it("suppression retractions and key compromise notices", () => {
    const r = load("records.json");
    expect(verifySuppressionRetraction(r.retraction, r.retraction_signer_keys, r.retraction_threshold)).toBe(true);
    expect(verifyKeyCompromiseNotice(r.key_compromise, r.witness_keys, r.witness_quorum)).toBe(true);
    expect(verifyKeyCompromiseNotice(r.key_compromise, r.witness_keys, r.witness_quorum + 1)).toBe(false);
  });
  it("participant enrollment records", () => {
    const v = load("enrollment.json");
    for (const c of v.valid) {
      const r = verifyEnrollment(c.signed, v.network_id);
      expect(r.ok, c.name).toBe(true);
      if (r.ok) expect(r.key_id, c.name).toBe(c.key_id);
    }
    for (const c of v.invalid) expect(verifyEnrollment(c.signed, v.network_id).ok, c.name).toBe(false);
    expect(verifyEnrollment(v.valid[0].signed, "another-network").ok).toBe(false);
  });
  it("message certificate and suppression notice", () => {
    const c = load("certificate.json");
    const result = verifyMessageCertificate(c.certificate, c.trusted_genesis_hash);
    expect(result.checks.filter((x) => !x.ok)).toEqual([]);
    const s = load("suppression.json");
    expect(verifySuppressionNotice(s.notice, s.signer_keys, s.threshold)).toBe(true);
  });
  it("sealed family messages", async () => {
    const v = load("seal.json");
    for (const c of v.cases) {
      const key = deriveSealKey(fromHex(c.family_secret_hex), c.network_id, c.payload_nonce);
      expect(toHex(key)).toBe(c.seal_key_hex);
      expect(sealWithKey(key, fromHex(c.plaintext_utf8_hex), fromHex(c.iv_hex))).toEqual(c.sealed);
      const opened = openSealed(key, c.sealed);
      expect(toHex(utf8(canonicalize(opened)))).toBe(c.plaintext_utf8_hex);
      expect(() => openSealed(fromHex(v.wrong_key_hex), c.sealed)).toThrow();
      const tampered = { ...c.sealed, ciphertext: (c.sealed.ciphertext[0] === "A" ? "B" : "A") + c.sealed.ciphertext.slice(1) };
      expect(() => openSealed(key, tampered)).toThrow();
    }
  });
});
