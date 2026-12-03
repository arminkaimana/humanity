/**
 * HMP 2 relay client (HMP-2 Sections 8 and 10). Everything read from a relay is verified on this device before it is
 * shown or kept; everything published is created and signed on this device.
 */
import * as v2 from "@humanity/protocol/v2";

/**
 * The official relay. A convenience, never a dependency: any relay address can be used instead. The app takes the
 * network from the relay's /v2/info and labels every network other than `humanity` as a test network.
 */
export const OFFICIAL_RELAY = "https://humanmemoryprotocol.org";

/**
 * Development builds may start with another relay, set at bundle time with EXPO_PUBLIC_HUMANITY_RELAY, so that a test
 * device never writes to the public network. Release builds always start with the official relay.
 */
const devRelay = typeof __DEV__ !== "undefined" && __DEV__ ? process.env.EXPO_PUBLIC_HUMANITY_RELAY : undefined;
export const DEFAULT_RELAY = devRelay && /^https?:\/\//.test(devRelay) ? devRelay : OFFICIAL_RELAY;
export const isTestNetwork = (network: string) => network !== v2.PUBLIC_NETWORK;

export type FetchFn = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

export interface RelayInfo {
  network: string;
  software: string;
  min_difficulty: Record<string, number>;
  max_event_bytes: number;
  policy: string;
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
    this.name = "RelayError";
  }
}

export interface VerifiedMemory {
  id: string;
  event: v2.Event<v2.MemoryBody>;
}

export interface SubmitResult {
  ok: boolean;
  status: number;
  code: string;
  message: string;
}

export type EventLookup =
  | { state: "ok"; id: string; event: v2.Event; signed: v2.SignedEvent }
  | { state: "withheld"; reason: string; by: string | null }
  | { state: "not_found" }
  | { state: "invalid"; issues: string[] };

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);

/** Accepts https:// addresses and, for development, http://localhost and private-network addresses. */
export function normalizeRelayUrl(input: string): string | null {
  const s = input.trim().replace(/\/+$/, "");
  if (/^https:\/\/[A-Za-z0-9.-]+(?::\d{1,5})?(?:\/[^\s?#]*)?$/.test(s)) return s;
  if (/^http:\/\/(?:localhost|127\.0\.0\.1|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$/.test(s)) return s;
  return null;
}

export class RelayClient {
  private infoCache: Promise<RelayInfo> | null = null;

  constructor(
    readonly baseUrl: string,
    private readonly fetchFn: FetchFn = globalThis.fetch as unknown as FetchFn,
  ) {}

  private async getJson(path: string): Promise<unknown> {
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, { headers: { accept: "application/json" } });
    } catch (e) {
      throw new RelayError(0, "network", (e as Error).message);
    }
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

  info(): Promise<RelayInfo> {
    if (!this.infoCache) {
      this.infoCache = this.getJson("/v2/info").then(
        (raw) => {
          const r = (raw ?? {}) as Record<string, unknown>;
          const min: Record<string, number> = {};
          for (const [k, v] of Object.entries((r.min_difficulty as Record<string, unknown>) ?? {})) if (typeof v === "number") min[k] = v;
          const network = str(r.network);
          if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(network)) throw new RelayError(0, "invalid_info", "The relay did not name a valid network");
          return {
            network,
            software: str(r.software),
            min_difficulty: min,
            max_event_bytes: typeof r.max_event_bytes === "number" ? r.max_event_bytes : v2.V2_LIMITS.maxEventBytes,
            policy: str(r.policy),
            retention: str(r.retention),
            accepts_submissions: r.accepts_submissions === true,
          };
        },
        (e: unknown) => {
          this.infoCache = null;
          throw e;
        },
      );
    }
    return this.infoCache;
  }

  /** One page of memories in the order the relay received them, each verified on this device. */
  async listMemories(after?: string, limit = 50): Promise<{ memories: VerifiedMemory[]; rejected: number; next: string; more: boolean }> {
    const { network } = await this.info();
    const params = new URLSearchParams({ kind: "memory", limit: String(limit) });
    if (after) params.set("after", after);
    const raw = ((await this.getJson(`/v2/events?${params}`)) ?? {}) as { events?: unknown; next?: unknown; more?: unknown };
    const memories: VerifiedMemory[] = [];
    let rejected = 0;
    for (const value of Array.isArray(raw.events) ? raw.events : []) {
      const r = v2.verifySignedEvent<v2.MemoryBody>(value, network);
      if (r.ok && r.event.kind === "memory") memories.push({ id: r.id, event: r.event });
      else rejected++;
    }
    return { memories, rejected, next: str(raw.next, after ?? ""), more: raw.more === true };
  }

  /** Verified manifests the relay holds (used to choose segments that few Guardians keep). */
  async listManifests(maxPages = 5): Promise<v2.Event[]> {
    const { network } = await this.info();
    const out: v2.Event[] = [];
    let after: string | undefined;
    for (let page = 0; page < maxPages; page++) {
      const params = new URLSearchParams({ kind: "manifest", limit: "500" });
      if (after) params.set("after", after);
      const raw = ((await this.getJson(`/v2/events?${params}`)) ?? {}) as { events?: unknown; next?: unknown; more?: unknown };
      for (const value of Array.isArray(raw.events) ? raw.events : []) {
        const r = v2.verifySignedEvent(value, network);
        if (r.ok && r.event.kind === "manifest") out.push(r.event);
      }
      if (raw.more !== true || typeof raw.next !== "string") break;
      after = raw.next;
    }
    return out;
  }

  async lookup(id: string): Promise<EventLookup> {
    const { network } = await this.info();
    try {
      const value = await this.getJson(`/v2/events/${encodeURIComponent(id)}`);
      const r = v2.verifySignedEvent(value, network);
      if (!r.ok) return { state: "invalid", issues: [...new Set(r.issues.map((i) => i.code))] };
      if (r.id !== id) return { state: "invalid", issues: ["id_mismatch"] };
      return { state: "ok", id, event: r.event, signed: value as v2.SignedEvent };
    } catch (e) {
      if (e instanceof RelayError && e.status === 404) return { state: "not_found" };
      if (e instanceof RelayError && e.status === 451) {
        const d = (e.details ?? {}) as { reason?: unknown; by?: unknown };
        return { state: "withheld", reason: str(d.reason, "policy"), by: typeof d.by === "string" ? d.by : null };
      }
      throw e;
    }
  }

  async submit(signed: v2.SignedEvent): Promise<SubmitResult> {
    try {
      const res = await this.fetchFn(`${this.baseUrl}/v2/events`, { method: "POST", body: JSON.stringify(signed), headers: { "content-type": "application/json" } });
      let body: { status?: string; error?: { code?: string; message?: string } } = {};
      try {
        body = JSON.parse(await res.text()) as typeof body;
      } catch {
        body = {};
      }
      if (res.ok) return { ok: true, status: res.status, code: body.status ?? "accepted", message: "" };
      return { ok: false, status: res.status, code: body.error?.code ?? "http_error", message: body.error?.message ?? `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, status: 0, code: "network", message: (e as Error).message };
    }
  }
}
