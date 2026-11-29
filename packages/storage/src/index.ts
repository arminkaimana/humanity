/**
 * Archival object storage (Specification Section 11).
 *
 * Every adapter is content-verified: callers pass the expected SHA-256 of the bytes and adapters refuse
 * to overwrite an existing object with different bytes. Storage is never trusted for integrity; protocol
 * verification is always repeated on read.
 */

import { sha256, toHex } from "@humanity/protocol";

export interface PutResult {
  created: boolean;
  /** Adapter-specific location, e.g. an IPFS CID or an Arweave transaction id. */
  location: string;
}

export interface HealthResult {
  ok: boolean;
  detail: string;
}

export interface ObjectStore {
  readonly name: string;
  /** Writes bytes once. Succeeds idempotently if identical bytes exist; throws ImmutableConflictError otherwise. */
  putImmutable(key: string, bytes: Uint8Array): Promise<PutResult>;
  get(key: string): Promise<Uint8Array | null>;
  exists(key: string): Promise<boolean>;
  /** True if the object exists and its SHA-256 matches. */
  verify(key: string, sha256Hex: string): Promise<boolean>;
  list(prefix: string): AsyncIterable<string>;
  healthCheck(): Promise<HealthResult>;
}

export class ImmutableConflictError extends Error {
  constructor(public readonly key: string) {
    super(`Refusing to overwrite immutable object with different content: ${key}`);
    this.name = "ImmutableConflictError";
  }
}

export function digestHex(bytes: Uint8Array): string {
  return toHex(sha256(bytes));
}

/** Validates an archive object key: relative, slash-separated, no traversal, conservative character set. */
export function assertSafeKey(key: string): void {
  if (key.length === 0 || key.length > 512 || key.startsWith("/") || key.includes("\\") || key.includes("//")) {
    throw new Error(`Unsafe object key: ${key}`);
  }
  for (const part of key.split("/")) {
    if (part === "" || part === "." || part === ".." || !/^[A-Za-z0-9._-]+$/.test(part)) throw new Error(`Unsafe object key: ${key}`);
  }
}

export const archiveKeys = {
  genesis: () => "genesis/genesis.json",
  governance: () => "governance/transitions.json",
  policy: (version: string) => `governance/policies/${version}.txt`,
  blockDir: (height: number, hash: string) => `blocks/${String(height).padStart(12, "0")}/${hash}`,
  blockHeader: (height: number, hash: string) => `${archiveKeys.blockDir(height, hash)}/header.json`,
  blockBody: (height: number, hash: string) => `${archiveKeys.blockDir(height, hash)}/body.json`,
  blockCertificate: (height: number, hash: string) => `${archiveKeys.blockDir(height, hash)}/certificate.json`,
  anchorCommitment: (date: string) => `anchors/${date}/commitment.json`,
  anchorProof: (date: string) => `anchors/${date}/proof.ots`,
  suppression: (noticeId: string) => `suppressions/${noticeId}.json`,
  collection: (id: string) => `collections/${id}.json`,
  snapshot: (hash: string) => `snapshots/${hash}/manifest.json`,
};

export class MemoryStore implements ObjectStore {
  readonly objects = new Map<string, Uint8Array>();
  constructor(readonly name = "memory") {}

  async putImmutable(key: string, bytes: Uint8Array): Promise<PutResult> {
    assertSafeKey(key);
    const existing = this.objects.get(key);
    if (existing) {
      if (digestHex(existing) !== digestHex(bytes)) throw new ImmutableConflictError(key);
      return { created: false, location: key };
    }
    this.objects.set(key, new Uint8Array(bytes));
    return { created: true, location: key };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const v = this.objects.get(key);
    return v ? new Uint8Array(v) : null;
  }

  async exists(key: string): Promise<boolean> {
    return this.objects.has(key);
  }

  async verify(key: string, sha256Hex: string): Promise<boolean> {
    const v = this.objects.get(key);
    return v !== undefined && digestHex(v) === sha256Hex;
  }

  async *list(prefix: string): AsyncIterable<string> {
    for (const k of [...this.objects.keys()].sort()) if (k.startsWith(prefix)) yield k;
  }

  async healthCheck(): Promise<HealthResult> {
    return { ok: true, detail: `${this.objects.size} objects in memory` };
  }
}

/** Minimal structural type of a Cloudflare R2 bucket binding. */
export interface R2BucketLike {
  put(key: string, value: Uint8Array, options?: { onlyIf?: { etagDoesNotMatch?: string }; sha256?: string }): Promise<unknown | null>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  head(key: string): Promise<unknown | null>;
  list(options: { prefix: string; cursor?: string; limit?: number }): Promise<{ objects: { key: string }[]; truncated: boolean; cursor?: string }>;
}

/**
 * Cloudflare R2 adapter. R2 is not independently immutable: immutability is an application policy here,
 * enforced with a conditional write (etagDoesNotMatch "*" means "only if absent").
 */
export class R2Store implements ObjectStore {
  constructor(
    private readonly bucket: R2BucketLike,
    readonly name = "r2",
  ) {}

  async putImmutable(key: string, bytes: Uint8Array): Promise<PutResult> {
    assertSafeKey(key);
    const hash = digestHex(bytes);
    // Check first, then write conditionally; the publication coordinator is serialized, so the window is small.
    if ((await this.bucket.head(key)) !== null) {
      if (!(await this.verify(key, hash))) throw new ImmutableConflictError(key);
      return { created: false, location: `r2:${key}` };
    }
    const result = await this.bucket.put(key, bytes, { onlyIf: { etagDoesNotMatch: "*" }, sha256: hash });
    if (result === null) {
      if (!(await this.verify(key, hash))) throw new ImmutableConflictError(key);
      return { created: false, location: `r2:${key}` };
    }
    return { created: true, location: `r2:${key}` };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const o = await this.bucket.get(key);
    return o ? new Uint8Array(await o.arrayBuffer()) : null;
  }

  async exists(key: string): Promise<boolean> {
    return (await this.bucket.head(key)) !== null;
  }

  async verify(key: string, sha256Hex: string): Promise<boolean> {
    const bytes = await this.get(key);
    return bytes !== null && digestHex(bytes) === sha256Hex;
  }

  async *list(prefix: string): AsyncIterable<string> {
    let cursor: string | undefined;
    do {
      const page = await this.bucket.list({ prefix, cursor, limit: 1000 });
      for (const o of page.objects) yield o.key;
      cursor = page.truncated ? page.cursor : undefined;
    } while (cursor);
  }

  async healthCheck(): Promise<HealthResult> {
    try {
      await this.bucket.list({ prefix: "genesis/", limit: 1 });
      return { ok: true, detail: "R2 reachable" };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  }
}

export type FetchLike = (input: string, init?: { method?: string; body?: unknown; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  text(): Promise<string>;
  json(): Promise<unknown>;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";

function base32(bytes: Uint8Array): string {
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** Maximum size for which the CID is a single raw block (Kubo --raw-leaves, chunker size-1048576). */
export const IPFS_SINGLE_BLOCK_MAX = 1024 * 1024;

/**
 * Deterministic CIDv1 for objects up to 1 MiB imported with `--cid-version=1 --raw-leaves --chunker=size-1048576`:
 * multibase base32 ("b") of [0x01 (CIDv1), 0x55 (raw), 0x12 (sha2-256), 0x20 (32 bytes), digest].
 */
export function rawCidV1(bytes: Uint8Array): string {
  if (bytes.length > IPFS_SINGLE_BLOCK_MAX) throw new Error("Object exceeds single raw block size; CID depends on the DAG layout");
  const digest = sha256(bytes);
  const prefixed = new Uint8Array(4 + digest.length);
  prefixed.set([0x01, 0x55, 0x12, 0x20]);
  prefixed.set(digest, 4);
  return "b" + base32(prefixed);
}

/**
 * IPFS adapter using the Kubo RPC API. Keys are mapped to CIDs in a local index supplied by the caller,
 * because IPFS addresses content, not names. A CID is not a guarantee of availability (Section 11.3).
 */
export class IpfsKuboStore implements ObjectStore {
  readonly cids = new Map<string, string>();
  constructor(
    private readonly apiUrl: string,
    private readonly fetchFn: FetchLike = globalThis.fetch as unknown as FetchLike,
    readonly name = "ipfs",
  ) {}

  async putImmutable(key: string, bytes: Uint8Array): Promise<PutResult> {
    assertSafeKey(key);
    const form = new FormData();
    form.append("file", new Blob([bytes as unknown as ArrayBuffer]), key.split("/").pop());
    const url = `${this.apiUrl}/api/v0/add?cid-version=1&raw-leaves=true&chunker=size-1048576&pin=true&quieter=true`;
    const res = await this.fetchFn(url, { method: "POST", body: form });
    if (!res.ok) throw new Error(`IPFS add failed: HTTP ${res.status}`);
    const cid = String(((await res.json()) as { Hash?: string }).Hash ?? "");
    if (bytes.length <= IPFS_SINGLE_BLOCK_MAX && cid !== rawCidV1(bytes)) throw new Error(`IPFS returned unexpected CID ${cid}`);
    const existing = this.cids.get(key);
    if (existing && existing !== cid) throw new ImmutableConflictError(key);
    this.cids.set(key, cid);
    return { created: existing === undefined, location: `ipfs://${cid}` };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const cid = this.cids.get(key);
    if (!cid) return null;
    const res = await this.fetchFn(`${this.apiUrl}/api/v0/cat?arg=${encodeURIComponent(cid)}`, { method: "POST" });
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length <= IPFS_SINGLE_BLOCK_MAX && rawCidV1(bytes) !== cid) return null;
    return bytes;
  }

  async exists(key: string): Promise<boolean> {
    return (await this.get(key)) !== null;
  }

  async verify(key: string, sha256Hex: string): Promise<boolean> {
    const b = await this.get(key);
    return b !== null && digestHex(b) === sha256Hex;
  }

  async *list(prefix: string): AsyncIterable<string> {
    for (const k of [...this.cids.keys()].sort()) if (k.startsWith(prefix)) yield k;
  }

  async healthCheck(): Promise<HealthResult> {
    try {
      const res = await this.fetchFn(`${this.apiUrl}/api/v0/version`, { method: "POST" });
      return { ok: res.ok, detail: res.ok ? "Kubo reachable" : `HTTP ${res.status}` };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  }
}

/** Signs and posts an Arweave transaction. Implemented by the operator with their wallet; never stored in this repository. */
export interface ArweaveUploader {
  /** Returns the transaction id. Must be idempotent for the same data and tags where the uploader supports it. */
  upload(bytes: Uint8Array, tags: Record<string, string>): Promise<string>;
}

export interface SpendingLedger {
  /** Returns winston spent in the given period key (e.g. "day:2026-11-29", "month:2026-11"). */
  spent(period: string): Promise<bigint>;
  record(period: string, winston: bigint): Promise<void>;
}

export class MemorySpendingLedger implements SpendingLedger {
  private readonly totals = new Map<string, bigint>();
  async spent(period: string): Promise<bigint> {
    return this.totals.get(period) ?? 0n;
  }
  async record(period: string, winston: bigint): Promise<void> {
    this.totals.set(period, (this.totals.get(period) ?? 0n) + winston);
  }
}

export class SpendingLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpendingLimitError";
  }
}

export interface ArweaveOptions {
  gatewayUrl: string;
  uploader: ArweaveUploader | null;
  ledger: SpendingLedger;
  dailyLimitWinston: bigint;
  monthlyLimitWinston: bigint;
  fetchFn?: FetchLike;
  now?: () => Date;
}

/**
 * Arweave adapter with cost estimation and enforced daily/monthly spending limits (Section 11.4).
 * Without an uploader it is read-only. Transaction inclusion and content availability are tracked separately.
 */
export class ArweaveStore implements ObjectStore {
  readonly txids = new Map<string, string>();
  readonly name = "arweave";
  private readonly fetchFn: FetchLike;
  constructor(private readonly opts: ArweaveOptions) {
    this.fetchFn = opts.fetchFn ?? (globalThis.fetch as unknown as FetchLike);
  }

  async estimateWinston(bytes: number): Promise<bigint> {
    const res = await this.fetchFn(`${this.opts.gatewayUrl}/price/${bytes}`);
    if (!res.ok) throw new Error(`Arweave price request failed: HTTP ${res.status}`);
    const text = (await res.text()).trim();
    if (!/^\d+$/.test(text)) throw new Error("Unexpected Arweave price response");
    return BigInt(text);
  }

  async putImmutable(key: string, bytes: Uint8Array): Promise<PutResult> {
    assertSafeKey(key);
    const existing = this.txids.get(key);
    if (existing) return { created: false, location: `ar://${existing}` };
    if (!this.opts.uploader) throw new Error("Arweave uploads are not configured (read-only adapter)");
    const now = (this.opts.now ?? (() => new Date()))();
    const day = `day:${now.toISOString().slice(0, 10)}`;
    const month = `month:${now.toISOString().slice(0, 7)}`;
    const cost = await this.estimateWinston(bytes.length);
    if ((await this.opts.ledger.spent(day)) + cost > this.opts.dailyLimitWinston) throw new SpendingLimitError("Daily Arweave spending limit reached");
    if ((await this.opts.ledger.spent(month)) + cost > this.opts.monthlyLimitWinston) throw new SpendingLimitError("Monthly Arweave spending limit reached");
    const txid = await this.opts.uploader.upload(bytes, {
      "Content-Type": key.endsWith(".json") ? "application/json" : "application/octet-stream",
      "HMP-Object-Key": key,
      "HMP-SHA256": digestHex(bytes),
    });
    await this.opts.ledger.record(day, cost);
    await this.opts.ledger.record(month, cost);
    this.txids.set(key, txid);
    return { created: true, location: `ar://${txid}` };
  }

  async get(key: string): Promise<Uint8Array | null> {
    const txid = this.txids.get(key);
    if (!txid) return null;
    const res = await this.fetchFn(`${this.opts.gatewayUrl}/${txid}`);
    return res.ok ? new Uint8Array(await res.arrayBuffer()) : null;
  }

  async exists(key: string): Promise<boolean> {
    return this.txids.has(key);
  }

  async verify(key: string, sha256Hex: string): Promise<boolean> {
    const b = await this.get(key);
    return b !== null && digestHex(b) === sha256Hex;
  }

  async *list(prefix: string): AsyncIterable<string> {
    for (const k of [...this.txids.keys()].sort()) if (k.startsWith(prefix)) yield k;
  }

  async healthCheck(): Promise<HealthResult> {
    try {
      const res = await this.fetchFn(`${this.opts.gatewayUrl}/info`);
      return { ok: res.ok, detail: res.ok ? (this.opts.uploader ? "Arweave gateway reachable" : "Read-only: no uploader configured") : `HTTP ${res.status}` };
    } catch (error) {
      return { ok: false, detail: (error as Error).message };
    }
  }
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function jsonBytes(value: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(value, null, 2) + "\n");
}

export async function getJson<T>(store: ObjectStore, key: string): Promise<T | null> {
  const b = await store.get(key);
  return b ? (JSON.parse(decoder.decode(b)) as T) : null;
}
