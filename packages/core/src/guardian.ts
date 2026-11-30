/**
 * Guardian Node (Specification Section 12): independent, verifying archive replication.
 *
 * A Guardian pins a genesis hash it obtained independently, pulls blocks from any number of untrusted peers,
 * verifies every object before storing it, recovers missing blocks from alternative sources, and never needs the
 * original website, Cloudflare or a central database. Peers are discovery hints, never trust authorities.
 */

import {
  ChainVerifier,
  PROTOCOL,
  PROTOCOL_VERSION,
  SEP,
  computeGenesisHash,
  formatTimestamp,
  isTombstone,
  objectHash,
  signEnrollment,
  type AvailabilityReceipt,
  type SignedRecord,
  type ArchiveBlock,
  type GenesisManifest,
  type GovernanceTransitionCertificate,
  type KeyPair,
} from "@humanity/protocol";
import { getJson, type ObjectStore } from "@humanity/storage";
import { iterateBlocks, listBlocks, readBlock, readGovernance, writeBlock, writeGenesis, writeGovernance } from "./archive.js";

export interface PeerSource {
  readonly name: string;
  genesis(): Promise<GenesisManifest>;
  transitions(): Promise<GovernanceTransitionCertificate[]>;
  headHeight(): Promise<number>;
  block(height: number): Promise<ArchiveBlock | null>;
}

/** Reads from any Humanity read API (official or mirror). */
export class HttpPeerSource implements PeerSource {
  constructor(
    readonly name: string,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}
  private async get<T>(path: string): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`${this.name} ${path}: HTTP ${res.status}`);
    const text = await res.text();
    if (text.length > 64 * 1024 * 1024) throw new Error("Response too large");
    return JSON.parse(text) as T;
  }
  genesis() {
    return this.get<GenesisManifest>("/v1/network/genesis");
  }
  transitions() {
    return this.get<GovernanceTransitionCertificate[]>("/v1/governance/epochs");
  }
  async headHeight() {
    return Number((await this.get<{ height: number }>("/v1/network/head")).height);
  }
  async block(height: number): Promise<ArchiveBlock | null> {
    try {
      const b = await this.get<{ header: ArchiveBlock["header"]; certificate: ArchiveBlock["certificate"]; block_hash: string }>(`/v1/blocks/${height}`);
      const body = await this.get<ArchiveBlock["body"]>(`/v1/blocks/by-hash/${b.block_hash}/body`);
      return { header: b.header, body, certificate: b.certificate };
    } catch {
      return null;
    }
  }
}

/** Reads from a local or mounted archive directory (an exported package, another Guardian's disk, an institution's copy). */
export class StorePeerSource implements PeerSource {
  constructor(
    readonly name: string,
    private readonly store: ObjectStore,
  ) {}
  async genesis() {
    const g = await getJson<GenesisManifest>(this.store, "genesis/genesis.json");
    if (!g) throw new Error(`${this.name}: no genesis manifest`);
    return g;
  }
  transitions() {
    return readGovernance(this.store);
  }
  async headHeight() {
    const { blocks } = await listBlocks(this.store);
    return blocks.length ? blocks[blocks.length - 1]!.height : 0;
  }
  async block(height: number) {
    const { blocks } = await listBlocks(this.store);
    const loc = blocks.find((b) => b.height === height);
    return loc ? readBlock(this.store, loc) : null;
  }
}

export interface SyncReport {
  ok: boolean;
  head_height: number;
  head_hash: string;
  fetched: number;
  rejected: { peer: string; height: number; reason: string }[];
  errors: string[];
}

export class GuardianNode {
  constructor(
    readonly store: ObjectStore,
    private readonly pinnedGenesisHash: string,
    private readonly key: KeyPair | null = null,
  ) {}

  private async localGenesis(): Promise<GenesisManifest | null> {
    return getJson<GenesisManifest>(this.store, "genesis/genesis.json");
  }

  /** Verifies the complete local copy from genesis. */
  async verifyLocal(): Promise<{ ok: boolean; height: number; hash: string; sequence: number; issues: string[] }> {
    const genesis = await this.localGenesis();
    if (!genesis) return { ok: true, height: 0, hash: this.pinnedGenesisHash, sequence: 0, issues: [] };
    if (computeGenesisHash(genesis) !== this.pinnedGenesisHash) return { ok: false, height: 0, hash: "", sequence: 0, issues: ["Local genesis does not match the pinned hash"] };
    const v = new ChainVerifier(genesis, await readGovernance(this.store));
    for await (const b of iterateBlocks(this.store)) v.verifyNext(b);
    const r = v.finish();
    return { ok: r.ok, height: r.head_height, hash: r.head_hash, sequence: v.headSequence, issues: r.issues.map((i) => `${i.height}: ${i.code}`) };
  }

  /** Pulls and verifies new history from peers, trying each peer per block until one serves a valid block. */
  async sync(peers: PeerSource[]): Promise<SyncReport> {
    const report: SyncReport = { ok: false, head_height: 0, head_hash: "", fetched: 0, rejected: [], errors: [] };
    let genesis = await this.localGenesis();
    if (!genesis) {
      for (const p of peers) {
        try {
          const g = await p.genesis();
          if (computeGenesisHash(g) === this.pinnedGenesisHash) {
            genesis = g;
            await writeGenesis(this.store, g);
            break;
          }
          report.errors.push(`${p.name}: genesis does not match the pinned hash (ignored)`);
        } catch (error) {
          report.errors.push(`${p.name}: ${(error as Error).message}`);
        }
      }
      if (!genesis) return { ...report, errors: [...report.errors, "No peer served the pinned genesis manifest"] };
    }

    // Governance: accept the longest valid transition chain offered by any peer that extends ours.
    let transitions = await readGovernance(this.store);
    for (const p of peers) {
      try {
        const offered = await p.transitions();
        if (offered.length <= transitions.length) continue;
        new ChainVerifier(genesis, offered); // throws if invalid
        if (transitions.every((t, i) => objectHash(SEP.GOVERNANCE, t.transition) === objectHash(SEP.GOVERNANCE, offered[i]!.transition))) transitions = offered;
        else report.errors.push(`${p.name}: offered a conflicting governance history (evidence kept by operator)`);
      } catch (error) {
        report.errors.push(`${p.name}: invalid governance history: ${(error as Error).message}`);
      }
    }
    await writeGovernance(this.store, transitions);

    const local = await this.verifyLocal();
    if (!local.ok) return { ...report, errors: [...report.errors, ...local.issues], head_height: local.height };
    const v = new ChainVerifier(genesis, transitions);
    v.resumeFrom(local.height, local.hash, local.sequence);
    let target = local.height;
    for (const p of peers) {
      try {
        target = Math.max(target, await p.headHeight());
      } catch (error) {
        report.errors.push(`${p.name}: ${(error as Error).message}`);
      }
    }
    for (let h = local.height + 1; h <= target; h++) {
      let stored = false;
      for (const p of peers) {
        const b = await p.block(h).catch(() => null);
        if (!b) continue;
        const probe = new ChainVerifier(genesis, transitions);
        probe.resumeFrom(v.nextHeight - 1, v.headHash, v.headSequence);
        const r = probe.verifyNext(b);
        if (!r.ok) {
          report.rejected.push({ peer: p.name, height: h, reason: r.issues.map((i) => i.code).join(",") });
          continue;
        }
        v.verifyNext(b);
        await writeBlock(this.store, b);
        report.fetched++;
        stored = true;
        break;
      }
      if (!stored) {
        report.errors.push(`No peer served a valid block at height ${h}`);
        break;
      }
    }
    const final = v.finish();
    return { ...report, ok: report.errors.filter((e) => e.startsWith("No peer")).length === 0, head_height: final.head_height, head_hash: final.head_hash };
  }

  /**
   * Signed availability receipt (Sections 12.1 and 49.4): states what this Guardian holds and verified, not who
   * operates it. `complete` is false when the local copy holds tombstones in place of some content.
   */
  async availabilityReceipt(networkId: string, now: Date): Promise<SignedRecord<AvailabilityReceipt>> {
    if (!this.key) throw new Error("Guardian has no signing key");
    const local = await this.verifyLocal();
    if (!local.ok) throw new Error(`Local archive does not verify: ${local.issues.slice(0, 3).join("; ")}`);
    let complete = true;
    for await (const b of iterateBlocks(this.store)) if (b.body.entries.some(isTombstone)) complete = false;
    const record: AvailabilityReceipt = {
      protocol: PROTOCOL,
      version: PROTOCOL_VERSION,
      type: "availability_receipt",
      network_id: networkId,
      public_key: this.key.publicKey,
      head_height: local.height,
      head_hash: local.hash,
      complete,
      checked_at: formatTimestamp(now),
    };
    return signEnrollment(record, this.key.secretKey);
  }
}
