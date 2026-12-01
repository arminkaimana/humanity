/**
 * HMP 2 Relay (HMP-2 Section 8): accepts verified events under its own published policy and serves them.
 *
 * A Relay's refusal never affects validity. Its policy is local: minimum difficulty per kind, accepted kinds, a clock
 * skew limit, a daily limit per client, filter lists it applies, and an optional content check (for example the
 * legal-only check of the official deployment). No IP address is stored; rate limiting uses a daily keyed hash.
 */

import type { SqlDatabase } from "@humanity/database";
import { moderateLegalOnly, type ModerationClassifier } from "@humanity/moderation";
import { v2 } from "@humanity/protocol";
import { AppError, day, hmacHex, iso, type Clock } from "../util.js";
import { EventStore, type SignedEvent } from "./store.js";

export interface RelayPolicy {
  network: string;
  software: string;
  /** Minimum difficulty per kind; kinds not listed use `defaultMinDifficulty`. */
  minDifficulty: Partial<Record<v2.EventKind, number>>;
  defaultMinDifficulty: number;
  acceptedKinds: v2.EventKind[];
  /** Refuse events whose created_at is further in the future than this. */
  maxFutureSeconds: number;
  /** Events per client per UTC day; 0 disables the limit. */
  dailyLimitPerClient: number;
  /** Plain-language content policy published at /v2/info. */
  policy: string;
  retention: string;
  filterLists: string[];
  operatorKey: string | null;
  /** Secret for the daily keyed hash of client identifiers. */
  abuseSecret: string;
}

export type ContentDecision = { ok: true } | { ok: false; status: number; code: string; message: string; reasons?: string[] };
export type ContentCheck = (event: v2.Event<v2.MemoryBody>) => Promise<ContentDecision>;

/**
 * Content check of the official deployment under moderation policy 2.0: refuse only illegal content; refuse
 * sensitive public text with a suggestion to keep it private; fail closed when the classifier is unavailable.
 */
export function legalOnlyContentCheck(classifier: ModerationClassifier | null): ContentCheck {
  return async (event) => {
    const b = event.body;
    const decision = await moderateLegalOnly(
      { content: b.content, contextNote: b.context_note, displayName: b.display_name, region: b.origin?.region ?? null, lineageLabel: b.lineage?.public_label ?? null, language: b.language },
      { exact: false, near: false },
      { classifier, sealed: false },
    );
    switch (decision.outcome) {
      case "publish":
        return { ok: true };
      case "reject":
        return { ok: false, status: 403, code: "illegal_content", message: "This relay does not accept this content.", reasons: decision.reasons };
      case "family_only":
        return {
          ok: false,
          status: 403,
          code: "sensitive_content",
          message: "This text looks personal or sensitive. Public memories are kept by strangers indefinitely; keep it in a private family space instead.",
          reasons: decision.reasons,
        };
      default:
        return { ok: false, status: 503, code: "moderation_unavailable", message: "The content check is unavailable. Nothing was stored; try again later." };
    }
  };
}

export function defaultRelayPolicy(network: string, abuseSecret: string): RelayPolicy {
  return {
    network,
    software: "humanity-node/hmp2",
    minDifficulty: { memory: v2.RECOMMENDED_MEMORY_DIFFICULTY },
    defaultMinDifficulty: 8,
    acceptedKinds: [...v2.EVENT_KINDS],
    maxFutureSeconds: 600,
    dailyLimitPerClient: 200,
    policy: "Accepts every valid HMP 2 event of this network, subject to the minimum difficulty and rate limits.",
    retention: "Keeps accepted events indefinitely unless retracted by their author or covered by an applied filter list.",
    filterLists: [],
    operatorKey: null,
    abuseSecret,
  };
}

export interface RelayInfo {
  protocol: "HMP";
  version: 2;
  type: "relay_info";
  network: string;
  software: string;
  min_difficulty: Record<string, number>;
  max_event_bytes: number;
  policy: string;
  filter_lists: string[];
  retention: string;
  operator_key: string | null;
}

export class RelayService {
  readonly store: EventStore;

  constructor(
    private readonly db: SqlDatabase,
    readonly policy: RelayPolicy,
    private readonly clock: Clock,
    private readonly contentCheck: ContentCheck | null = null,
  ) {
    this.store = new EventStore(db, policy.network, clock, { filterLists: policy.filterLists });
  }

  info(): RelayInfo {
    const min: Record<string, number> = {};
    for (const k of v2.EVENT_KINDS) if (this.policy.acceptedKinds.includes(k)) min[k] = this.minDifficulty(k);
    return {
      protocol: "HMP",
      version: 2,
      type: "relay_info",
      network: this.policy.network,
      software: this.policy.software,
      min_difficulty: min,
      max_event_bytes: v2.V2_LIMITS.maxEventBytes,
      policy: this.policy.policy,
      filter_lists: this.policy.filterLists,
      retention: this.policy.retention,
      operator_key: this.policy.operatorKey,
    };
  }

  minDifficulty(kind: v2.EventKind): number {
    return this.policy.minDifficulty[kind] ?? this.policy.defaultMinDifficulty;
  }

  private async rateLimit(clientIdentifier: string): Promise<void> {
    if (this.policy.dailyLimitPerClient <= 0) return;
    const now = this.clock.now();
    const bucket = `hmp2:${hmacHex(this.policy.abuseSecret, `${day(now)}:${clientIdentifier}`)}`;
    const expires = iso(new Date(now.getTime() + 48 * 3600_000));
    await this.db.run("INSERT INTO rate_limits (bucket, count, expires_at) VALUES (?, 1, ?) ON CONFLICT(bucket) DO UPDATE SET count = count + 1", [bucket, expires]);
    const row = await this.db.first<{ count: number }>("SELECT count FROM rate_limits WHERE bucket = ?", [bucket]);
    if ((row?.count ?? 0) > this.policy.dailyLimitPerClient) throw new AppError(429, "rate_limited", "Too many events from this client today.");
  }

  /**
   * Verifies and stores one event. Returns { status, id }: 202 for a new event, 200 when already held.
   * Throws AppError 422 (invalid), 403 (refused by policy), 413, 429, 503.
   */
  async submit(value: unknown, clientIdentifier: string, opts: { trusted?: boolean } = {}): Promise<{ status: 200 | 202; id: string }> {
    const r = v2.verifySignedEvent(value);
    if (!r.ok) {
      const size = r.issues.find((i) => i.code === "size");
      if (size) throw new AppError(413, "too_large", "Event too large");
      throw new AppError(422, "invalid_event", "The event does not verify under HMP 2", r.issues.slice(0, 20));
    }
    const event = r.event;
    if (event.network !== this.policy.network) throw new AppError(422, "network_mismatch", `This relay serves the network "${this.policy.network}"`);
    if (await this.store.has(r.id)) return { status: 200, id: r.id };
    if (!opts.trusted) {
      if (!this.policy.acceptedKinds.includes(event.kind)) throw new AppError(403, "kind_not_accepted", `This relay does not accept ${event.kind} events`);
      const min = this.minDifficulty(event.kind);
      if (event.difficulty < min) throw new AppError(403, "difficulty_too_low", `This relay requires difficulty ${min} for ${event.kind} events`, { required: min });
      if (Date.parse(event.created_at) - this.clock.now().getTime() > this.policy.maxFutureSeconds * 1000) {
        throw new AppError(403, "created_in_future", "created_at is too far in the future; check the device clock");
      }
      if (v2.isTransientKind(event.kind) && v2.isExpired(event.body as { expires_at: string }, this.clock.now())) {
        throw new AppError(403, "expired", "This transient event has already expired");
      }
      await this.rateLimit(clientIdentifier);
      if (event.kind === "memory" && this.contentCheck) {
        const decision = await this.contentCheck(event as v2.Event<v2.MemoryBody>);
        if (!decision.ok) throw new AppError(decision.status, decision.code, decision.message, decision.reasons ? { reasons: decision.reasons } : undefined);
      }
    }
    const result = await this.store.put(value as SignedEvent, r.id);
    if (result === "created" && v2.isTransientKind(event.kind)) await this.purgeExpiredSometimes();
    return { status: result === "created" ? 202 : 200, id: r.id };
  }

  private lastPurge = 0;

  /** Deletes expired transient events at most once an hour, so that Relays forget messages without a scheduler. */
  private async purgeExpiredSometimes(): Promise<void> {
    const now = this.clock.now().getTime();
    if (now - this.lastPurge < 3600_000) return;
    this.lastPurge = now;
    await this.store.purgeExpired();
  }

  /** Serves an event, or throws 404 / 451 (withheld, with the reason and the event that caused it). */
  async event(id: string): Promise<SignedEvent> {
    if (!/^[0-9a-f]{64}$/.test(id)) throw new AppError(400, "bad_parameter", "Expected an event identifier");
    const found = await this.store.get(id);
    if (!found) throw new AppError(404, "not_found", "This relay does not hold that event");
    if (found.withheld) throw new AppError(451, "withheld", "This relay no longer serves that event", { id, reason: found.withheld.reason, by: found.withheld.by });
    return found.signed;
  }
}
