/**
 * Runs the Offline Humanity Reader's protocol code (the <script id="hmp-core"> block of humanity-reader.html)
 * in Node against the shared protocol vectors, so the reader computes exactly what the reference implementations compute.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..", "..", "..");
const html = readFileSync(join(__dirname, "..", "humanity-reader.html"), "utf8");
const vectors = (name: string) => JSON.parse(readFileSync(join(root, "tests", "protocol-vectors", name), "utf8"));

function block(id: string): string {
  const m = new RegExp(`<script[^>]*id="${id}"[^>]*>([\\s\\S]*?)</script>`).exec(html);
  if (!m) throw new Error(`script block ${id} not found`);
  return m[1]!;
}

type Core = Record<string, (...args: any[]) => any>;
/** Evaluates the core in an isolated function scope; `cryptoImpl` lets a test simulate a browser without WebCrypto. */
function loadCore(cryptoImpl: unknown = globalThis.crypto): Core {
  const fn = new Function("globalThis", "window", `${block("hmp-core")}\nreturn HMP;`);
  const core = fn({ crypto: cryptoImpl }, undefined) as Core;
  const words = block("bip39-english").split(/\s+/).filter((w) => w && !w.startsWith("#"));
  core.setWordlist!(words);
  return core;
}

const HMP = loadCore();
const NoCrypto = loadCore(null);

describe("reader core: canonical JSON and identifiers", () => {
  it("canonicalizes the JCS vectors", () => {
    for (const c of vectors("jcs.json").valid) {
      expect(HMP.canonicalize!(JSON.parse(c.input_json))).toBe(c.canonical);
      expect(Buffer.from(HMP.utf8!(c.canonical)).toString("hex")).toBe(c.canonical_utf8_hex);
    }
  });
  it("rejects values outside the integer profile", () => {
    expect(() => HMP.canonicalize!({ a: 1.5 })).toThrow();
    expect(() => HMP.canonicalize!({ a: 2 ** 53 })).toThrow();
    expect(() => HMP.canonicalize!({ a: "\ud800" })).toThrow();
  });
  it("computes the same message_id and entry_digest as the reference implementations", async () => {
    const cases = vectors("messages.json").cases;
    expect(cases.length).toBeGreaterThan(0);
    for (const c of cases) {
      expect(HMP.canonicalize!(c.payload)).toBe(c.canonical);
      expect(await HMP.messageId!(c.payload)).toBe(c.message_id);
      expect(await NoCrypto.messageId!(c.payload)).toBe(c.message_id);
      if (c.entry) expect(await HMP.entryDigest!(c.entry)).toBe(c.entry_digest);
    }
  });
  it("has a correct fallback SHA-256", () => {
    for (const n of [0, 1, 55, 56, 63, 64, 65, 1000]) {
      const data = new Uint8Array(n).map((_, i) => (i * 31 + 7) & 255);
      expect(HMP.toHex!(HMP.sha256Sync!(data))).toBe(createHash("sha256").update(data).digest("hex"));
    }
  });
});

describe("reader core: Merkle trees, blocks and archive", () => {
  it("computes RFC 9162 roots", async () => {
    for (const c of vectors("merkle.json").cases) expect(await HMP.merkleRoot!(c.ids)).toBe(c.root);
  });
  it("recomputes block hashes, body hashes, Merkle roots and the genesis hash of the archive vectors", async () => {
    const dir = join(root, "tests", "protocol-vectors", "archive");
    const expected = JSON.parse(readFileSync(join(dir, "expected.json"), "utf8"));
    const genesis = JSON.parse(readFileSync(join(dir, "genesis.json"), "utf8"));
    expect(await HMP.genesisHash!(genesis)).toBe(expected.genesis_hash);
    const files = readdirSync(join(dir, "blocks")).sort();
    const hashes: string[] = [];
    const bodies: string[] = [];
    let previous = expected.genesis_hash;
    for (const f of files) {
      const b = JSON.parse(readFileSync(join(dir, "blocks", f), "utf8"));
      const hash = await HMP.blockHash!(b.header);
      hashes.push(hash);
      expect(b.header.previous_block_hash).toBe(previous);
      previous = hash;
      const digests = await Promise.all(b.body.entries.map((e: any) => (HMP.isTombstone!(e) ? e.entry_digest : HMP.entryDigest!(e))));
      const body = await HMP.bodyHash!(digests);
      bodies.push(body);
      expect(body).toBe(b.header.body_hash);
      expect(await HMP.merkleRoot!(b.body.entries.map((e: any) => e.message_id))).toBe(b.header.merkle_root);
      for (const e of b.body.entries) if (!HMP.isTombstone!(e)) expect(await HMP.messageId!(e.payload)).toBe(e.message_id);
      expect(b.certificate.block_hash).toBe(hash);
    }
    expect(hashes).toEqual(expected.block_hashes);
    expect(bodies).toEqual(expected.body_hashes);
  });
  it("still verifies a block whose entry was replaced by a redaction tombstone", async () => {
    const b = JSON.parse(readFileSync(join(root, "tests", "protocol-vectors", "archive", "redacted-block-000000000002.json"), "utf8"));
    const header = b.header ?? b;
    if (!b.body) return;
    expect(b.body.entries.some((e: any) => HMP.isTombstone!(e))).toBe(true);
    const digests = await Promise.all(b.body.entries.map((e: any) => (HMP.isTombstone!(e) ? e.entry_digest : HMP.entryDigest!(e))));
    expect(await HMP.bodyHash!(digests)).toBe(header.body_hash);
  });
});

describe("reader core: keys and signatures", () => {
  it("computes key identifiers and verifies Ed25519 signatures when WebCrypto supports Ed25519", async () => {
    const supported = await HMP.ed25519Supported!();
    for (const c of vectors("signatures.json").cases) {
      expect(await HMP.keyId!(c.public_key)).toBe(c.key_id);
      const result = await HMP.verifyDomain!(c.public_key, c.signature, c.separator, HMP.fromHex!(c.data_hex));
      if (supported) {
        expect(result).toBe(true);
        const tampered = HMP.fromHex!(c.data_hex);
        tampered[0] ^= 1;
        expect(await HMP.verifyDomain!(c.public_key, c.signature, c.separator, tampered)).toBe(false);
        expect(await HMP.verifyDomain!(c.public_key, c.signature, "HMP:WITNESS_SIG:1", HMP.fromHex!(c.data_hex))).toBe(c.separator === "HMP:WITNESS_SIG:1");
      } else expect(result).toBeNull();
    }
    expect(await NoCrypto.verifyDomain!("x", "y", "HMP:AUTHOR:1", new Uint8Array(0))).toBeNull();
  });
});

describe("reader core: lineage", () => {
  it("parses BIP-39 words and hex and derives the lineage tag vectors", async () => {
    for (const c of vectors("lineage.json").cases) {
      expect(HMP.toHex!(HMP.parseFamilyKey!(c.words))).toBe(c.secret_hex);
      expect(HMP.toHex!(HMP.parseFamilyKey!(c.secret_hex.replace(/(.{4})/g, "$1-")))).toBe(c.secret_hex);
      expect(await HMP.lineageTag!(HMP.parseFamilyKey!(c.words), c.network_id, c.iterations)).toBe(c.tag);
      if (c.iterations <= 1000) expect(await NoCrypto.lineageTag!(HMP.fromHex!(c.secret_hex), c.network_id, c.iterations)).toBe(c.tag);
    }
  });
  it("rejects words with a bad checksum or unknown words", () => {
    expect(() => HMP.parseFamilyKey!("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon")).toThrow(/checksum/);
    expect(() => HMP.parseFamilyKey!("notaword ".repeat(12))).toThrow();
  });
});
