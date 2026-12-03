/**
 * What the messenger needs from a Relay (HMP-2 Section 8.1): its network and minimum difficulty, listing events by
 * kind, author, author key_id or mailbox, and submitting. Everything returned is untrusted and verified by the caller.
 */
import { v2 } from "@humanity/protocol";

export interface ListQuery {
  kind: "key_package" | "mls_message";
  author?: string;
  /** key_id of the author key (HMP-2 Section 8.1). */
  authorId?: string;
  mailboxes?: string[];
  after?: string;
  limit?: number;
}

export interface SubmitResult {
  ok: boolean;
  status: number;
  code: string;
  message: string;
}

export interface MessagingRelay {
  readonly baseUrl: string;
  info(): Promise<{ network: string; min_difficulty: Record<string, number> }>;
  list(q: ListQuery): Promise<{ events: unknown[]; next: string; more: boolean }>;
  submit(signed: v2.SignedEvent): Promise<SubmitResult>;
}

export type FetchFn = (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** A Relay reached over HTTP. */
export class HttpRelay implements MessagingRelay {
  private infoCache: Promise<{ network: string; min_difficulty: Record<string, number> }> | null = null;

  constructor(
    readonly baseUrl: string,
    private readonly fetchFn: FetchFn = globalThis.fetch as unknown as FetchFn,
  ) {}

  private async json(path: string): Promise<unknown> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, { headers: { accept: "application/json" } });
    const text = await res.text();
    if (!res.ok) throw new Error(`relay answered ${res.status}: ${text.slice(0, 200)}`);
    return v2.parseStrictJson(text);
  }

  info() {
    this.infoCache ??= this.json("/v2/info").then(
      (raw) => {
        const r = raw as { network?: unknown; min_difficulty?: unknown };
        if (typeof r.network !== "string") throw new Error("the relay did not name its network");
        const min: Record<string, number> = {};
        for (const [k, v] of Object.entries((r.min_difficulty as Record<string, unknown>) ?? {})) if (typeof v === "number") min[k] = v;
        return { network: r.network, min_difficulty: min };
      },
      (e: unknown) => {
        this.infoCache = null;
        throw e;
      },
    );
    return this.infoCache;
  }

  async list(q: ListQuery) {
    const p = new URLSearchParams({ kind: q.kind, limit: String(q.limit ?? 200) });
    if (q.author) p.set("author", q.author);
    if (q.authorId) p.set("author_id", q.authorId);
    if (q.mailboxes) p.set("mailbox", q.mailboxes.join(","));
    if (q.after) p.set("after", q.after);
    const r = ((await this.json(`/v2/events?${p}`)) ?? {}) as { events?: unknown; next?: unknown; more?: unknown };
    return { events: Array.isArray(r.events) ? r.events : [], next: typeof r.next === "string" ? r.next : (q.after ?? ""), more: r.more === true };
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
