/**
 * Minimal OpenTimestamps support (Specification Section 10): stamping through public calendar servers,
 * proof (de)serialization, upgrading pending attestations, and checking Bitcoin attestations against block headers.
 *
 * The produced .ots files follow the OpenTimestamps format and are intended to be verifiable with the reference
 * client (`ots verify -f commitment.bin proof.ots`). Independent verification with the reference client and a
 * Bitcoin node remains the authoritative check; this module never reports "confirmed" without a header comparison.
 */

import { ripemd160, sha1 } from "@noble/hashes/legacy.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { concatBytes, equalBytes, fromHex, toHex } from "@humanity/protocol";

export const OTS_MAGIC = fromHex("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294");
export const TAG_PENDING = "83dfe30d2ef90c8e";
export const TAG_BITCOIN = "0588960d73d71901";

export type Attestation =
  | { kind: "pending"; uri: string }
  | { kind: "bitcoin"; height: number }
  | { kind: "unknown"; tag: string; payload: Uint8Array };

export interface OtsOp {
  tag: number;
  arg: Uint8Array | null;
  child: OtsNode;
}

export interface OtsNode {
  attestations: Attestation[];
  ops: OtsOp[];
}

const BINARY_OPS = new Set([0xf0, 0xf1]); // append, prepend
const UNARY_OPS = new Set([0x08, 0x02, 0x03, 0x67, 0xf2, 0xf3]); // sha256, sha1, ripemd160, keccak256, reverse, hexlify

class Reader {
  pos = 0;
  constructor(private readonly b: Uint8Array) {}
  byte(): number {
    if (this.pos >= this.b.length) throw new Error("Truncated OpenTimestamps data");
    return this.b[this.pos++]!;
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.b.length) throw new Error("Truncated OpenTimestamps data");
    const out = this.b.slice(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  varuint(): number {
    let value = 0;
    let shift = 0;
    for (;;) {
      const b = this.byte();
      value += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return value;
      shift += 7;
      if (shift > 49) throw new Error("varuint too large");
    }
  }
  varbytes(max = 8192): Uint8Array {
    const n = this.varuint();
    if (n > max) throw new Error("varbytes too large");
    return this.bytes(n);
  }
  get done(): boolean {
    return this.pos >= this.b.length;
  }
}

function varuint(n: number): Uint8Array {
  const out: number[] = [];
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b |= 0x80;
    out.push(b);
  } while (n > 0);
  return new Uint8Array(out);
}

function varbytes(b: Uint8Array): Uint8Array {
  return concatBytes(varuint(b.length), b);
}

function parseAttestation(r: Reader): Attestation {
  const tag = toHex(r.bytes(8));
  const payload = r.varbytes();
  const pr = new Reader(payload);
  if (tag === TAG_PENDING) return { kind: "pending", uri: new TextDecoder().decode(pr.varbytes(1000)) };
  if (tag === TAG_BITCOIN) return { kind: "bitcoin", height: pr.varuint() };
  return { kind: "unknown", tag, payload };
}

function parseNode(r: Reader, depth = 0): OtsNode {
  if (depth > 256) throw new Error("OpenTimestamps proof too deep");
  const node: OtsNode = { attestations: [], ops: [] };
  const item = (tag: number) => {
    if (tag === 0x00) node.attestations.push(parseAttestation(r));
    else if (BINARY_OPS.has(tag)) {
      const arg = r.varbytes(4096);
      node.ops.push({ tag, arg, child: parseNode(r, depth + 1) });
    } else if (UNARY_OPS.has(tag)) node.ops.push({ tag, arg: null, child: parseNode(r, depth + 1) });
    else throw new Error(`Unknown OpenTimestamps tag 0x${tag.toString(16)}`);
  };
  for (;;) {
    const tag = r.byte();
    if (tag === 0xff) {
      item(r.byte());
      continue;
    }
    item(tag);
    break;
  }
  return node;
}

function serializeAttestation(a: Attestation): Uint8Array {
  if (a.kind === "pending") return concatBytes(new Uint8Array([0]), fromHex(TAG_PENDING), varbytes(varbytes(new TextEncoder().encode(a.uri))));
  if (a.kind === "bitcoin") return concatBytes(new Uint8Array([0]), fromHex(TAG_BITCOIN), varbytes(varuint(a.height)));
  return concatBytes(new Uint8Array([0]), fromHex(a.tag), varbytes(a.payload));
}

function serializeOp(op: OtsOp): Uint8Array {
  return concatBytes(new Uint8Array([op.tag]), op.arg ? varbytes(op.arg) : new Uint8Array(), serializeNode(op.child));
}

/** Serializes a node: every item but the last is prefixed with the fork marker 0xff. */
export function serializeNode(n: OtsNode): Uint8Array {
  const items = [...n.attestations.map(serializeAttestation), ...n.ops.map(serializeOp)];
  if (items.length === 0) throw new Error("Empty OpenTimestamps node");
  return concatBytes(...items.slice(0, -1).map((i) => concatBytes(new Uint8Array([0xff]), i)), items[items.length - 1]!);
}

export function parseTimestamp(bytes: Uint8Array): OtsNode {
  const r = new Reader(bytes);
  const node = parseNode(r);
  if (!r.done) throw new Error("Trailing data after OpenTimestamps timestamp");
  return node;
}

export interface OtsFile {
  digest: Uint8Array;
  timestamp: OtsNode;
}

/** Detached .ots file for a SHA-256 file digest. */
export function serializeOtsFile(f: OtsFile): Uint8Array {
  return concatBytes(OTS_MAGIC, varuint(1), new Uint8Array([0x08]), f.digest, serializeNode(f.timestamp));
}

export function parseOtsFile(bytes: Uint8Array): OtsFile {
  if (!equalBytes(bytes.slice(0, OTS_MAGIC.length), OTS_MAGIC)) throw new Error("Not an OpenTimestamps proof");
  const r = new Reader(bytes.slice(OTS_MAGIC.length));
  if (r.varuint() !== 1) throw new Error("Unsupported OpenTimestamps major version");
  if (r.byte() !== 0x08) throw new Error("Only SHA-256 file digests are supported");
  const digest = r.bytes(32);
  const timestamp = parseNode(r);
  if (!r.done) throw new Error("Trailing data in OpenTimestamps proof");
  return { digest, timestamp };
}

export function applyOp(tag: number, arg: Uint8Array | null, msg: Uint8Array): Uint8Array {
  switch (tag) {
    case 0xf0:
      return concatBytes(msg, arg!);
    case 0xf1:
      return concatBytes(arg!, msg);
    case 0x08:
      return sha256(msg);
    case 0x02:
      return sha1(msg);
    case 0x03:
      return ripemd160(msg);
    case 0x67:
      return keccak_256(msg);
    case 0xf2:
      return msg.slice().reverse();
    case 0xf3:
      return new TextEncoder().encode(toHex(msg));
    default:
      throw new Error("Unknown op");
  }
}

export interface AttestationAt {
  attestation: Attestation;
  /** The message (commitment) at the node holding the attestation. */
  message: Uint8Array;
  node: OtsNode;
}

export function collectAttestations(node: OtsNode, message: Uint8Array, out: AttestationAt[] = []): AttestationAt[] {
  for (const a of node.attestations) out.push({ attestation: a, message, node });
  for (const op of node.ops) collectAttestations(op.child, applyOp(op.tag, op.arg, message), out);
  return out;
}

export type FetchFn = (url: string, init?: { method?: string; body?: Uint8Array; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer> }>;

export const DEFAULT_CALENDARS = ["https://a.pool.opentimestamps.org", "https://b.pool.opentimestamps.org", "https://a.pool.eternitywall.com"];

/** Submits a digest to calendars and merges their responses into one timestamp. Requires at least one success. */
export async function stamp(digest: Uint8Array, calendars: string[], fetchFn: FetchFn): Promise<{ file: OtsFile; calendars: string[]; errors: string[] }> {
  const nodes: OtsNode[] = [];
  const ok: string[] = [];
  const errors: string[] = [];
  for (const c of calendars) {
    try {
      const res = await fetchFn(`${c}/digest`, { method: "POST", body: digest, headers: { "content-type": "application/octet-stream", accept: "application/vnd.opentimestamps.v1" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      nodes.push(parseTimestamp(new Uint8Array(await res.arrayBuffer())));
      ok.push(c);
    } catch (error) {
      errors.push(`${c}: ${(error as Error).message}`);
    }
  }
  if (nodes.length === 0) throw new Error(`No calendar accepted the digest: ${errors.join("; ")}`);
  const merged: OtsNode = { attestations: nodes.flatMap((n) => n.attestations), ops: nodes.flatMap((n) => n.ops) };
  return { file: { digest, timestamp: merged }, calendars: ok, errors };
}

/** Replaces pending attestations with upgraded calendar timestamps where the calendar has completed them. */
export async function upgrade(file: OtsFile, fetchFn: FetchFn, allowedCalendars: string[]): Promise<{ changed: boolean; errors: string[] }> {
  let changed = false;
  const errors: string[] = [];
  for (const at of collectAttestations(file.timestamp, file.digest)) {
    if (at.attestation.kind !== "pending") continue;
    const uri = at.attestation.uri;
    if (!allowedCalendars.includes(uri)) {
      errors.push(`Calendar not in allow-list: ${uri}`);
      continue;
    }
    try {
      const res = await fetchFn(`${uri}/timestamp/${toHex(at.message)}`, { headers: { accept: "application/vnd.opentimestamps.v1" } });
      if (res.status === 404) continue; // not yet confirmed
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const upgraded = parseTimestamp(new Uint8Array(await res.arrayBuffer()));
      at.node.attestations = at.node.attestations.filter((a) => a !== at.attestation);
      at.node.attestations.push(...upgraded.attestations);
      at.node.ops.push(...upgraded.ops);
      changed = true;
    } catch (error) {
      errors.push(`${uri}: ${(error as Error).message}`);
    }
  }
  return { changed, errors };
}

/** Source of Bitcoin block headers, e.g. a local Bitcoin node or an Esplora-compatible API (with disclosed trust). */
export interface BitcoinHeaderSource {
  readonly description: string;
  /** Merkle root of the block at `height`, as hex in internal byte order (the order stored in the header). */
  merkleRootAt(height: number): Promise<string | null>;
  tipHeight(): Promise<number>;
}

export class EsploraHeaderSource implements BitcoinHeaderSource {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchFn: (url: string) => Promise<{ ok: boolean; text(): Promise<string>; json(): Promise<unknown> }> = fetch as never,
  ) {}
  get description(): string {
    return `Esplora API at ${this.baseUrl} (third-party trust assumption)`;
  }
  async merkleRootAt(height: number): Promise<string | null> {
    const h = await this.fetchFn(`${this.baseUrl}/block-height/${height}`);
    if (!h.ok) return null;
    const hash = (await h.text()).trim();
    const b = await this.fetchFn(`${this.baseUrl}/block/${hash}`);
    if (!b.ok) return null;
    const display = String(((await b.json()) as { merkle_root?: string }).merkle_root ?? "");
    return /^[0-9a-f]{64}$/.test(display) ? toHex(fromHex(display).reverse()) : null;
  }
  async tipHeight(): Promise<number> {
    const r = await this.fetchFn(`${this.baseUrl}/blocks/tip/height`);
    return Number((await r.text()).trim());
  }
}

export interface BitcoinVerification {
  status: "pending" | "bitcoin_included" | "confirmed" | "verification_failed";
  height: number | null;
  confirmations: number | null;
  detail: string;
}

/** Status per Section 10.2. "confirmed" requires a header match and at least `minConfirmations` confirmations. */
export async function verifyBitcoin(file: OtsFile, source: BitcoinHeaderSource | null, minConfirmations = 6): Promise<BitcoinVerification> {
  const atts = collectAttestations(file.timestamp, file.digest);
  const btc = atts.filter((a) => a.attestation.kind === "bitcoin");
  if (btc.length === 0) return { status: "pending", height: null, confirmations: null, detail: `${atts.length} pending attestation(s)` };
  const first = btc.sort((a, b) => (a.attestation as { height: number }).height - (b.attestation as { height: number }).height)[0]!;
  const height = (first.attestation as { height: number }).height;
  if (!source) return { status: "bitcoin_included", height, confirmations: null, detail: "Bitcoin attestation present; not checked against a block header" };
  const root = await source.merkleRootAt(height);
  if (!root) return { status: "bitcoin_included", height, confirmations: null, detail: `Header for block ${height} unavailable from ${source.description}` };
  if (root !== toHex(first.message)) return { status: "verification_failed", height, confirmations: null, detail: `Merkle root mismatch at block ${height}` };
  const confirmations = (await source.tipHeight()) - height + 1;
  return {
    status: confirmations >= minConfirmations ? "confirmed" : "bitcoin_included",
    height,
    confirmations,
    detail: `Matched block ${height} header via ${source.description}`,
  };
}
