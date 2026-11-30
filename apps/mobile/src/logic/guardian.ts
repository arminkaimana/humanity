/**
 * The built-in Guardian (SPECIFICATION Section 9.2, HMP-2 Section 9.1). Opt-in, with a storage limit the person
 * chooses, Wi-Fi and charging conditions by default, and segments that favor parts of the archive few others keep.
 * Syncing and storage use the node's own code (@humanity/core/portable), so every event is verified before it is kept.
 */
import type { SqlDatabase } from "@humanity/database";
import { EventStore, GuardianSync, HttpRelayClient, type Clock, type FetchLike, type StoreStats, type SyncReport } from "@humanity/core/portable";
import * as v2 from "@humanity/protocol/v2";
import { DEFAULT_RELAY } from "./relay";

export const MIN_QUOTA_MB = 10;
export const MAX_QUOTA_MB = 5120;
export const QUOTA_PRESETS_MB = [10, 50, 200, 1024, 5120] as const;
/** Segment sizes offered: the whole archive, or 1/4, 1/16, 1/64 or 1/256 of it. */
export const SEGMENT_BITS_CHOICES = [0, 2, 4, 6, 8] as const;
/** Automatic syncs run at most this often while the app is open. */
export const AUTO_SYNC_INTERVAL_MS = 15 * 60_000;

export interface GuardianSettings {
  enabled: boolean;
  quotaMb: number;
  wifiOnly: boolean;
  chargingOnly: boolean;
  segmentBits: number;
  segments: number[];
  relays: string[];
  /** Network of the copy, fixed when the Guardian is first enabled. */
  network: string | null;
}

export function defaultGuardianSettings(): GuardianSettings {
  return { enabled: false, quotaMb: 50, wifiOnly: true, chargingOnly: true, segmentBits: 4, segments: [], relays: [DEFAULT_RELAY], network: null };
}

export function clampQuotaMb(mb: number): number {
  if (!Number.isFinite(mb)) return MIN_QUOTA_MB;
  return Math.min(MAX_QUOTA_MB, Math.max(MIN_QUOTA_MB, Math.round(mb)));
}

export const quotaBytes = (mb: number) => clampQuotaMb(mb) * 1024 * 1024;

export type Connection = "wifi" | "ethernet" | "cellular" | "none" | "unknown";
export type Power = "charging" | "full" | "unplugged" | "unknown";
export type Blocker = "disabled" | "offline" | "needs_wifi" | "needs_charging" | "no_segment" | "quota_full";

/** Why an automatic sync may not run now; an empty list means it may. Unknown conditions count as not met. */
export function blockers(s: GuardianSettings, env: { connection: Connection; power: Power }, stats: Pick<StoreStats, "bytes"> | null = null): Blocker[] {
  const out: Blocker[] = [];
  if (!s.enabled) out.push("disabled");
  if (env.connection === "none") out.push("offline");
  else if (s.wifiOnly && env.connection !== "wifi" && env.connection !== "ethernet") out.push("needs_wifi");
  if (s.chargingOnly && env.power !== "charging" && env.power !== "full") out.push("needs_charging");
  if (s.segmentBits > 0 && s.segments.length === 0) out.push("no_segment");
  if (stats && stats.bytes >= quotaBytes(s.quotaMb)) out.push("quota_full");
  return out;
}

/** True when the manifest's scope covers the whole of segment `segment` at `bits`. */
function covers(scope: v2.ManifestBody["scope"], bits: number, segment: number): boolean {
  if (!scope.kinds.includes("memory")) return false;
  if (scope.segment_bits > bits) return false;
  return segment >> (bits - scope.segment_bits) === scope.segment;
}

/**
 * Segments at `bits` ordered from the least to the most kept, judged by the distinct authors of the newest manifests
 * that cover each one. Ties are broken by `random` so that new Guardians spread out. Manifests are claims, not proof:
 * this only helps choose what to keep and is never shown as a measure of safety.
 */
export function rankSegments(bits: number, manifests: readonly v2.Event[], random: () => number = Math.random): number[] {
  const count = 2 ** bits;
  const holders: Set<string>[] = Array.from({ length: count }, () => new Set());
  for (const e of manifests) {
    if (e.kind !== "manifest") continue;
    const scope = (e.body as v2.ManifestBody).scope;
    for (let s = 0; s < count; s++) if (covers(scope, bits, s)) holders[s]!.add(e.author);
  }
  const order = Array.from({ length: count }, (_, s) => ({ s, n: holders[s]!.size, r: random() }));
  order.sort((a, b) => a.n - b.n || a.r - b.r);
  return order.map((o) => o.s);
}

export interface GuardianRun {
  report: SyncReport;
  network: string;
}

/**
 * One sync pass from the chosen relays into the Guardian database, within the storage limit.
 * The caller checks `blockers` first for automatic runs.
 */
export async function syncGuardian(db: SqlDatabase, s: GuardianSettings, network: string, clock: Clock, fetchFn?: FetchLike, maxPagesPerScope = 20): Promise<GuardianRun> {
  const store = new EventStore(db, network, clock);
  const peers = s.relays.map((u) => new HttpRelayClient(u, fetchFn));
  const sync = new GuardianSync(store, peers, { segmentBits: s.segmentBits, segments: s.segmentBits === 0 ? [] : s.segments }, clock, quotaBytes(s.quotaMb));
  return { report: await sync.syncOnce(maxPagesPerScope), network };
}

export async function guardianStats(db: SqlDatabase, network: string, clock: Clock): Promise<StoreStats> {
  return new EventStore(db, network, clock).stats();
}

/** Deletes the whole Guardian copy and its sync positions. Personal data lives elsewhere and is not touched. */
export async function clearGuardian(db: SqlDatabase): Promise<void> {
  await db.batch([{ sql: "DELETE FROM hmp2_events" }, { sql: "DELETE FROM hmp2_tombstones" }, { sql: "DELETE FROM hmp2_sync_cursors" }, { sql: "DELETE FROM hmp2_manifest_lists" }]);
}
