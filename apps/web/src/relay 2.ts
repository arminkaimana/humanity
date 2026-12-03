/**
 * HMP 2 client for the website (docs/specification/HMP-2.md Sections 8 and 10).
 *
 * The website is one client among many. Everything it reads from a relay is verified in the browser before it is shown,
 * and everything it publishes is created and signed in the browser. No account exists.
 */
import * as v2 from "@humanity/protocol/v2";

const base = (import.meta.env.VITE_API_BASE as string | undefined)?.replace(/\/+$/, "") ?? "";

export const config = {
  relay: base,
  /** Network expected by this build; when empty, the relay's network is used. */
  network: ((import.meta.env.VITE_HMP2_NETWORK as string | undefined) || "").trim() || null,
  repositoryUrl: (import.meta.env.VITE_REPOSITORY_URL as string | undefined) || null,
};

export type MemoryEvent = v2.Event<v2.MemoryBody>;
export interface VerifiedMemory {
  id: string;
  event: MemoryEvent;
}

export interface RelayInfo {
  network: string;
  software: string;
  min_difficulty: Record<string, number>;
  max_event_bytes: number;
  policy: string;
  filter_lists: string[];
  retention: string;
  accepts_submissions: boolean;
}

export class RelayError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: unknown = null,
  ) {
    super(message);
  }
}

async function getJson(path: string): Promise<unknown> {
  const res = await fetch(`${base}${path}`, { headers: { accept: "application/json" } });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = v2.parseStrictJson(text);
  } catch {
    body = null;
  }
  if (!res.ok) {
    const e = (body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
    throw new RelayError(res.status, e?.code ?? "http_error", e?.message ?? `HTTP ${res.status}`, e?.details ?? null);
  }
  return body;
}

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

let infoPromise: Promise<RelayInfo> | null = null;
/** Relay description, checked against the network this build expects. */
export function relayInfo(): Promise<RelayInfo> {
  if (!infoPromise) {
    infoPromise = getJson("/v2/info")
      .then((raw) => {
        const r = (raw ?? {}) as Record<string, unknown>;
        const min: Record<string, number> = {};
        for (const [k, v] of Object.entries((r.min_difficulty as Record<string, unknown>) ?? {})) if (typeof v === "number") min[k] = v;
        const info: RelayInfo = {
          network: str(r.network),
          software: str(r.software),
          min_difficulty: min,
          max_event_bytes: typeof r.max_event_bytes === "number" ? r.max_event_bytes : 16384,
          policy: str(r.policy),
          filter_lists: Array.isArray(r.filter_lists) ? r.filter_lists.filter((x): x is string => typeof x === "string") : [],
          retention: str(r.retention),
          accepts_submissions: r.accepts_submissions === true,
        };
        if (config.network && info.network !== config.network) throw new RelayError(0, "network_mismatch", `The relay serves "${info.network}", not "${config.network}"`);
        return info;
      })
      .catch((e) => {
        infoPromise = null;
        throw e;
      });
  }
  return infoPromise;
}

export async function network(): Promise<string> {
  return config.network ?? (await relayInfo()).network;
}

export const isPublicNetwork = (name: string) => name === v2.PUBLIC_NETWORK;

/** One page of memories in the order the relay received them, each verified in the browser. */
export async function listMemories(after?: string): Promise<{ memories: VerifiedMemory[]; rejected: number; next: string; more: boolean }> {
  const net = await network();
  const params = new URLSearchParams({ kind: "memory", limit: "100" });
  if (after) params.set("after", after);
  const raw = (await getJson(`/v2/events?${params}`)) as { events?: unknown; next?: unknown; more?: unknown };
  const memories: VerifiedMemory[] = [];
  let rejected = 0;
  for (const value of Array.isArray(raw.events) ? raw.events : []) {
    const r = v2.verifySignedEvent<v2.MemoryBody>(value, net);
    if (r.ok && r.event.kind === "memory") memories.push({ id: r.id, event: r.event });
    else rejected++;
  }
  return { memories, rejected, next: str(raw.next, after ?? ""), more: raw.more === true };
}

/** The most recent memories, reading forward through the relay's list (suitable while the archive is small). */
export async function recentMemories(count: number, maxPages = 10): Promise<VerifiedMemory[]> {
  const all: VerifiedMemory[] = [];
  let after: string | undefined;
  for (let i = 0; i < maxPages; i++) {
    const page = await listMemories(after);
    all.push(...page.memories);
    if (!page.more) break;
    after = page.next;
  }
  return all.slice(-count).reverse();
}

export type EventLookup =
  | { state: "ok"; id: string; signed: v2.SignedEvent; event: v2.Event }
  | { state: "withheld"; reason: string; by: string | null }
  | { state: "not_found" }
  | { state: "invalid"; issues: string[] };

export async function lookupEvent(id: string): Promise<EventLookup> {
  try {
    const value = await getJson(`/v2/events/${encodeURIComponent(id)}`);
    const r = v2.verifySignedEvent(value, await network());
    if (!r.ok) return { state: "invalid", issues: [...new Set(r.issues.map((i) => i.code))] };
    if (r.id !== id) return { state: "invalid", issues: ["id_mismatch"] };
    return { state: "ok", id, signed: value as v2.SignedEvent, event: r.event };
  } catch (e) {
    if (e instanceof RelayError && e.status === 404) return { state: "not_found" };
    if (e instanceof RelayError && e.status === 451) {
      const d = (e.details ?? {}) as { reason?: unknown; by?: unknown };
      return { state: "withheld", reason: str(d.reason, "policy"), by: typeof d.by === "string" ? d.by : null };
    }
    throw e;
  }
}

export interface TimestampStatus {
  status: string | null;
  /** Bitcoin block heights named by proofs whose HMP part verifies in the browser. */
  proofs: { root: string; digest: string }[];
}

export async function timestampStatus(id: string): Promise<TimestampStatus> {
  const raw = (await getJson(`/v2/timestamps/${encodeURIComponent(id)}`)) as { status?: unknown; proofs?: unknown };
  const proofs: TimestampStatus["proofs"] = [];
  for (const p of Array.isArray(raw.proofs) ? raw.proofs : []) {
    const digest = v2.verifyTimestampProofStructure(p);
    if (digest && (p as v2.TimestampProof).id === id) proofs.push({ root: (p as v2.TimestampProof).commitment.merkle_root, digest });
  }
  return { status: typeof raw.status === "string" ? raw.status : null, proofs };
}

export async function relayStats(): Promise<{ events: number; bytes: number; withheld: number; by_kind: Record<string, number> }> {
  const r = (await getJson("/v2/stats")) as Record<string, unknown>;
  const n = (v: unknown) => (typeof v === "number" ? v : 0);
  const byKind: Record<string, number> = {};
  for (const [k, v] of Object.entries((r.by_kind as Record<string, unknown>) ?? {})) byKind[k] = n(v);
  return { events: n(r.events), bytes: n(r.bytes), withheld: n(r.withheld), by_kind: byKind };
}

export async function timestampCommitments(): Promise<{ root: string; count: number; status: string; bitcoin_block_height: number | null; created_at: string }[]> {
  const raw = await getJson("/v2/timestamps");
  return Array.isArray(raw)
    ? raw
        .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
        .map((x) => ({ root: str(x.root), count: typeof x.count === "number" ? x.count : 0, status: str(x.status), bitcoin_block_height: typeof x.bitcoin_block_height === "number" ? x.bitcoin_block_height : null, created_at: str(x.created_at) }))
    : [];
}

export interface SubmitResult {
  ok: boolean;
  status: number;
  code: string;
  message: string;
}

export async function submitEvent(signed: v2.SignedEvent): Promise<SubmitResult> {
  try {
    const res = await fetch(`${base}/v2/events`, { method: "POST", body: JSON.stringify(signed), headers: { "content-type": "application/json" } });
    const body = (await res.json().catch(() => ({}))) as { status?: string; error?: { code?: string; message?: string } };
    if (res.ok) return { ok: true, status: res.status, code: body.status ?? "accepted", message: "" };
    return { ok: false, status: res.status, code: body.error?.code ?? "http_error", message: body.error?.message ?? `HTTP ${res.status}` };
  } catch (e) {
    return { ok: false, status: 0, code: "network", message: (e as Error).message };
  }
}

export function errorText(e: unknown): string {
  if (e instanceof RelayError) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export { v2 };
