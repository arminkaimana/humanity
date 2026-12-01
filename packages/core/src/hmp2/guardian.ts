/**
 * HMP 2 Guardian (HMP-2 Section 9.1): keeps a verified copy of all segments or of chosen segments, obtained from any
 * number of untrusted sources, and describes it with signed manifests.
 */

import { canonicalize, v2, type KeyPair } from "@humanity/protocol";
import { iso, type Clock } from "../util.js";
import { EventStore, type SignedEvent } from "./store.js";

export interface GuardianScope {
  /** Kinds to keep; all kinds when omitted. */
  kinds?: v2.EventKind[];
  /** 0 for the whole archive. */
  segmentBits: number;
  /** Segments to keep when segmentBits > 0. */
  segments: number[];
}

export interface PeerPage {
  events: unknown[];
  /** Cursor to continue from. */
  next: string | null;
  /** True when the peer has more events right now. */
  more: boolean;
}

/** A source of events. Everything it returns is verified before storage. */
export interface PeerClient {
  readonly name: string;
  list(q: { after?: string; limit: number; segmentBits?: number; segment?: number; kinds?: string[] }): Promise<PeerPage>;
}

export type FetchLike = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

/** Reads events from any HMP 2 relay or mirror over HTTP. */
export class HttpRelayClient implements PeerClient {
  readonly name: string;
  constructor(
    readonly baseUrl: string,
    private readonly fetchFn: FetchLike = fetch as unknown as FetchLike,
  ) {
    this.name = baseUrl.replace(/\/$/, "");
  }

  /** GET with one retry on a transport error (for example a pooled connection the peer closed). */
  private async get(url: string): ReturnType<FetchLike> {
    try {
      return await this.fetchFn(url);
    } catch {
      return this.fetchFn(url);
    }
  }

  async list(q: { after?: string; limit: number; segmentBits?: number; segment?: number; kinds?: string[] }): Promise<PeerPage> {
    const params = new URLSearchParams({ limit: String(q.limit) });
    if (q.after) params.set("after", q.after);
    if (q.segmentBits) {
      params.set("segment_bits", String(q.segmentBits));
      params.set("segment", String(q.segment ?? 0));
    }
    if (q.kinds && q.kinds.length > 0) params.set("kinds", q.kinds.join(","));
    const res = await this.get(`${this.name}/v2/events?${params}`);
    if (!res.ok) throw new Error(`${this.name} answered ${res.status}`);
    const body = (await res.json()) as { events?: unknown; next?: unknown; more?: unknown };
    if (!Array.isArray(body.events)) throw new Error(`${this.name} returned no event list`);
    return { events: body.events, next: typeof body.next === "string" ? body.next : null, more: body.more === true };
  }

  async submit(signed: unknown): Promise<{ status: number; body: unknown }> {
    const res = await this.fetchFn(`${this.name}/v2/events`, { method: "POST", body: JSON.stringify(signed), headers: { "content-type": "application/json" } });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return { status: res.status, body };
  }

  async info(): Promise<unknown> {
    const res = await this.get(`${this.name}/v2/info`);
    if (!res.ok) throw new Error(`${this.name} answered ${res.status}`);
    return res.json();
  }
}

export interface PeerReport {
  peer: string;
  fetched: number;
  stored: number;
  already_held: number;
  rejected: number;
  rejected_examples: { id: string | null; codes: string[] }[];
  error: string | null;
}

export interface SyncReport {
  ok: boolean;
  quota_reached: boolean;
  peers: PeerReport[];
  stats: Awaited<ReturnType<EventStore["stats"]>>;
}

export class GuardianSync {
  constructor(
    readonly store: EventStore,
    private readonly peers: PeerClient[],
    readonly scope: GuardianScope,
    private readonly clock: Clock,
    /** Storage limit in bytes of canonical events; null for no limit. */
    private readonly quotaBytes: number | null = null,
  ) {
    if (scope.segmentBits < 0 || scope.segmentBits > 16) throw new RangeError("segmentBits must be 0..16");
    if (scope.segmentBits > 0 && scope.segments.length === 0) throw new RangeError("choose at least one segment");
  }

  private scopes(): { key: string; segmentBits: number; segment: number }[] {
    if (this.scope.segmentBits === 0) return [{ key: "all", segmentBits: 0, segment: 0 }];
    return this.scope.segments.map((s) => ({ key: `${this.scope.segmentBits}:${s}`, segmentBits: this.scope.segmentBits, segment: s }));
  }

  private async cursor(peer: string, scope: string): Promise<string | undefined> {
    const row = await this.store.db.first<{ cursor: string }>("SELECT cursor FROM hmp2_sync_cursors WHERE peer = ? AND scope = ?", [peer, scope]);
    return row?.cursor;
  }

  private async saveCursor(peer: string, scope: string, cursor: string): Promise<void> {
    await this.store.db.run(
      "INSERT INTO hmp2_sync_cursors (peer, scope, cursor, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(peer, scope) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at",
      [peer, scope, cursor, iso(this.clock.now())],
    );
  }

  /** Fetches new events from every peer, verifies each one and stores what is valid and in scope. */
  async syncOnce(maxPagesPerScope = 1000): Promise<SyncReport> {
    let bytes = (await this.store.stats()).bytes;
    let quotaReached = false;
    const reports: PeerReport[] = [];
    // Guardians never keep transient events (Section 3.7), whatever the configured scope says.
    const kinds = (this.scope.kinds ?? [...v2.EVENT_KINDS]).filter((k) => !v2.isTransientKind(k));
    for (const peer of this.peers) {
      const rep: PeerReport = { peer: peer.name, fetched: 0, stored: 0, already_held: 0, rejected: 0, rejected_examples: [], error: null };
      try {
        scopes: for (const s of this.scopes()) {
          let after = await this.cursor(peer.name, s.key);
          for (let page = 0; page < maxPagesPerScope; page++) {
            const res = await peer.list({ after, limit: 500, segmentBits: s.segmentBits, segment: s.segment, kinds: this.scope.kinds });
            for (const value of res.events) {
              rep.fetched++;
              const r = v2.verifySignedEvent(value, this.store.network);
              if (!r.ok) {
                rep.rejected++;
                if (rep.rejected_examples.length < 10) rep.rejected_examples.push({ id: r.id, codes: [...new Set(r.issues.map((i) => i.code))] });
                continue;
              }
              const inScope = kinds.includes(r.event.kind) && (s.segmentBits === 0 || v2.segmentOf(r.id, s.segmentBits) === s.segment);
              if (!inScope) {
                rep.rejected++;
                if (rep.rejected_examples.length < 10) rep.rejected_examples.push({ id: r.id, codes: ["out_of_scope"] });
                continue;
              }
              const size = new TextEncoder().encode(canonicalize(value)).length;
              if (this.quotaBytes !== null && bytes + size > this.quotaBytes) {
                quotaReached = true;
                break scopes;
              }
              const result = await this.store.put(value as SignedEvent, r.id);
              if (result === "created") {
                rep.stored++;
                bytes += size;
              } else rep.already_held++;
            }
            if (res.next && res.next !== after) {
              after = res.next;
              await this.saveCursor(peer.name, s.key, res.next);
            }
            if (!res.more || res.events.length === 0) break;
          }
        }
      } catch (error) {
        rep.error = (error as Error).message.slice(0, 300);
      }
      reports.push(rep);
      if (quotaReached) break;
    }
    const ok = reports.length > 0 && reports.some((r) => r.error === null);
    return { ok, quota_reached: quotaReached, peers: reports, stats: await this.store.stats() };
  }

  /**
   * Signs a manifest for each segment in scope with the node key and stores it with its identifier list.
   * The set contains every event this node holds in the scope, including events it withholds.
   */
  async publishManifests(key: KeyPair, label: string | null, difficulty = 0): Promise<{ id: string; signed: SignedEvent; count: number }[]> {
    const kinds = [...(this.scope.kinds ?? v2.EVENT_KINDS)].filter((k) => k !== "manifest" && !v2.isTransientKind(k)).sort() as v2.EventKind[];
    const out: { id: string; signed: SignedEvent; count: number }[] = [];
    const asOf = iso(this.clock.now());
    for (const s of this.scopes()) {
      const { held, tombstoned } = await this.store.scopeIds(kinds, s.segmentBits, s.segment);
      const ids = v2.toIdSet([...held, ...tombstoned]);
      const body: v2.ManifestBody = {
        label,
        scope: { kinds, segment_bits: s.segmentBits, segment: s.segment },
        count: ids.length,
        merkle_root: v2.setRoot(ids),
        as_of: asOf,
      };
      const prev = await this.store.db.first<{ id: string }>(
        "SELECT id FROM hmp2_events WHERE kind = 'manifest' AND author = ? AND json_extract(signed_json, '$.event.body.scope.segment_bits') = ? AND json_extract(signed_json, '$.event.body.scope.segment') = ? ORDER BY seq DESC LIMIT 1",
        [key.publicKey, s.segmentBits, s.segment],
      );
      const { id, signed } = v2.createEvent({ network: this.store.network, kind: "manifest", body, createdAt: asOf, prev: prev?.id ?? null, difficulty }, key.secretKey, key.publicKey);
      await this.store.put(signed as SignedEvent, id);
      await this.store.db.run("INSERT OR IGNORE INTO hmp2_manifest_lists (manifest_id, ids_text, created_at) VALUES (?, ?, ?)", [id, v2.formatIdList(ids), asOf]);
      out.push({ id, signed: signed as SignedEvent, count: ids.length });
    }
    return out;
  }
}
