/**
 * HMP 2 event store shared by Relays and Guardians (HMP-2 Sections 8 and 9), on SQLite or D1.
 *
 * Every row holds the exact signed event and is written only after full verification. The store also records which
 * events this node withholds (author retractions, applied filter lists, local policy) and which identifiers it knows
 * only as tombstones. Nothing here changes an event.
 */

import type { SqlDatabase, SqlStatement } from "@humanity/database";
import { canonicalize, v2 } from "@humanity/protocol";
import { iso, type Clock } from "../util.js";

export type SignedEvent = v2.SignedEvent;
export type Event = v2.Event;

export interface EventRow {
  seq: number;
  id: string;
  kind: string;
  author: string;
  created_at: string;
  signed_json: string;
  withheld_reason: string | null;
  withheld_by: string | null;
}

export interface ListQuery {
  kind?: string;
  kinds?: string[];
  author?: string;
  /** key_id of the author key (Section 8.1). */
  authorId?: string;
  /** Mailboxes of mls_message events (Section 4.10). */
  mailboxes?: string[];
  segmentBits?: number;
  segment?: number;
  after?: string;
  limit?: number;
}

export interface StoreStats {
  events: number;
  bytes: number;
  withheld: number;
  tombstones: number;
  by_kind: Record<string, number>;
}

export const MAX_PAGE = 500;

/** Range of segment16 values covered by (bits, segment). */
export function segmentRange(bits: number, segment: number): [number, number] {
  if (!Number.isInteger(bits) || bits < 0 || bits > 16) throw new RangeError("segment_bits must be 0..16");
  if (!Number.isInteger(segment) || segment < 0 || segment >= 2 ** bits) throw new RangeError("segment out of range");
  const shift = 16 - bits;
  return [segment << shift, (segment + 1) << shift];
}

function parseCursor(after: string | undefined): number {
  if (after === undefined || after === "") return 0;
  if (!/^[0-9]{1,15}$/.test(after)) throw new RangeError("invalid cursor");
  return Number(after);
}

export interface EventStoreOptions {
  /** Filter list event identifiers this node applies (Section 4.6). */
  filterLists?: string[];
}

export class EventStore {
  constructor(
    readonly db: SqlDatabase,
    readonly network: string,
    private readonly clock: Clock,
    private readonly options: EventStoreOptions = {},
  ) {}

  /**
   * Stores a verified event. Returns "created" or "exists". The caller MUST have verified the event with
   * v2.verifySignedEvent; this method re-checks the identifier and network only.
   */
  async put(signed: SignedEvent, id: string): Promise<"created" | "exists"> {
    const event = signed.event;
    if (event.network !== this.network) throw new Error("event belongs to another network");
    if (v2.computeEventId(event) !== id) throw new Error("identifier mismatch");
    const json = canonicalize(signed);
    const now = iso(this.clock.now());
    // Transient events (Section 3.7) carry their expiry and, for messages, their mailbox in indexed columns.
    const body = event.body as { expires_at?: unknown; mailbox?: unknown };
    const transient = v2.isTransientKind(event.kind);
    const expiresAt = transient && typeof body.expires_at === "string" ? body.expires_at : null;
    const mailbox = event.kind === "mls_message" && typeof body.mailbox === "string" ? body.mailbox : null;
    const r = await this.db.run(
      "INSERT OR IGNORE INTO hmp2_events (id, network, kind, author, created_at, segment16, bytes, signed_json, received_at, expires_at, mailbox, author_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, event.network, event.kind, event.author, event.created_at, v2.segmentOf(id, 16), new TextEncoder().encode(json).length, json, now, expiresAt, mailbox, v2.keyIdOf(event.author)],
    );
    if (r.changes === 0) return "exists";
    await this.applyEffects(id, event);
    return "created";
  }

  /** Withholding that follows from a newly stored event, and from earlier events that refer to it. */
  private async applyEffects(id: string, event: Event): Promise<void> {
    const statements: SqlStatement[] = [];
    // A retraction applies when its author is the target's author or a successor of it.
    if (event.kind === "retraction") {
      const target = (event.body as v2.RetractionBody).target;
      const t = await this.db.first<{ author: string }>("SELECT author FROM hmp2_events WHERE id = ?", [target]);
      if (t && (await this.isSameOrSuccessor(t.author, event.author))) {
        statements.push({ sql: "UPDATE hmp2_events SET withheld_reason = 'retracted', withheld_by = ? WHERE id = ? AND withheld_reason IS NULL", params: [id, target] });
      }
    }
    // An event that arrives after a retraction of it.
    const retractions = await this.db.all<{ id: string; author: string }>(
      "SELECT id, author FROM hmp2_events WHERE kind = 'retraction' AND json_extract(signed_json, '$.event.body.target') = ?",
      [id],
    );
    for (const r of retractions) {
      if (await this.isSameOrSuccessor(event.author, r.author)) {
        statements.push({ sql: "UPDATE hmp2_events SET withheld_reason = 'retracted', withheld_by = ? WHERE id = ? AND withheld_reason IS NULL", params: [r.id, id] });
        break;
      }
    }
    // Applied filter lists.
    const lists = this.options.filterLists ?? [];
    if (event.kind === "filter_list" && lists.includes(id)) {
      for (const e of (event.body as v2.FilterListBody).entries) {
        statements.push({ sql: "UPDATE hmp2_events SET withheld_reason = 'filtered', withheld_by = ? WHERE id = ? AND withheld_reason IS NULL", params: [id, e.id] });
      }
    }
    if (lists.length > 0) {
      const placeholders = lists.map(() => "?").join(",");
      const rows = await this.db.all<{ id: string; signed_json: string }>(`SELECT id, signed_json FROM hmp2_events WHERE id IN (${placeholders})`, lists);
      for (const row of rows) {
        const body = (JSON.parse(row.signed_json) as SignedEvent).event.body as v2.FilterListBody;
        if (body.entries.some((e) => e.id === id)) {
          statements.push({ sql: "UPDATE hmp2_events SET withheld_reason = 'filtered', withheld_by = ? WHERE id = ? AND withheld_reason IS NULL", params: [row.id, id] });
          break;
        }
      }
    }
    if (statements.length > 0) await this.db.batch(statements);
  }

  private async isSameOrSuccessor(key: string, later: string): Promise<boolean> {
    if (key === later) return true;
    const rows = await this.db.all<{ signed_json: string }>("SELECT signed_json FROM hmp2_events WHERE kind = 'key_rotation'");
    return v2.succession(rows.map((r) => (JSON.parse(r.signed_json) as SignedEvent).event))(key, later);
  }

  /** Marks an event withheld under this node's own policy (for example a legal obligation). */
  async withhold(id: string, reason: "policy" | "filtered" | "retracted", by: string | null): Promise<boolean> {
    const r = await this.db.run("UPDATE hmp2_events SET withheld_reason = ?, withheld_by = ? WHERE id = ?", [reason, by, id]);
    return r.changes > 0;
  }

  async addTombstone(id: string, reason: v2.Tombstone["reason"], by: string | null): Promise<void> {
    await this.db.run("INSERT OR IGNORE INTO hmp2_tombstones (id, reason, by_id, created_at) VALUES (?, ?, ?, ?)", [id, reason, by, iso(this.clock.now())]);
  }

  async has(id: string): Promise<boolean> {
    return (await this.db.first("SELECT 1 AS x FROM hmp2_events WHERE id = ?", [id])) !== null;
  }

  async get(id: string): Promise<{ signed: SignedEvent; withheld: { reason: string; by: string | null } | null } | null> {
    const row = await this.db.first<EventRow & { expires_at: string | null }>("SELECT * FROM hmp2_events WHERE id = ?", [id]);
    if (!row || (row.expires_at !== null && row.expires_at <= iso(this.clock.now()))) return null;
    return { signed: JSON.parse(row.signed_json) as SignedEvent, withheld: row.withheld_reason ? { reason: row.withheld_reason, by: row.withheld_by } : null };
  }

  private where(q: ListQuery): { sql: string; params: (string | number)[] } {
    // Expired transient events are never served or listed (Section 3.7).
    const clauses = ["withheld_reason IS NULL", "seq > ?", "(expires_at IS NULL OR expires_at > ?)"];
    const params: (string | number)[] = [parseCursor(q.after), iso(this.clock.now())];
    if (q.kind) {
      clauses.push("kind = ?");
      params.push(q.kind);
    }
    if (q.kinds && q.kinds.length > 0) {
      clauses.push(`kind IN (${q.kinds.map(() => "?").join(",")})`);
      params.push(...q.kinds);
    }
    if (q.author) {
      clauses.push("author = ?");
      params.push(q.author);
    }
    if (q.authorId) {
      clauses.push("author_id = ?");
      params.push(q.authorId);
    }
    if (q.mailboxes && q.mailboxes.length > 0) {
      clauses.push(`mailbox IN (${q.mailboxes.map(() => "?").join(",")})`);
      params.push(...q.mailboxes);
    }
    if (q.segmentBits !== undefined && q.segmentBits > 0) {
      const [lo, hi] = segmentRange(q.segmentBits, q.segment ?? 0);
      clauses.push("segment16 >= ? AND segment16 < ?");
      params.push(lo, hi);
    }
    return { sql: clauses.join(" AND "), params };
  }

  /** Served events in the order this node received them. */
  /**
   * Served events in the order this node received them. `next` is the cursor to continue from later (the position
   * after the last event returned, or the given cursor when nothing was returned); `more` tells whether to ask again now.
   */
  async list(q: ListQuery): Promise<{ events: SignedEvent[]; next: string; more: boolean }> {
    const limit = Math.min(Math.max(q.limit ?? 100, 1), MAX_PAGE);
    const w = this.where(q);
    const rows = await this.db.all<{ seq: number; signed_json: string }>(`SELECT seq, signed_json FROM hmp2_events WHERE ${w.sql} ORDER BY seq LIMIT ?`, [...w.params, limit]);
    const next = rows.length > 0 ? String(rows[rows.length - 1]!.seq) : String(parseCursor(q.after));
    return { events: rows.map((r) => JSON.parse(r.signed_json) as SignedEvent), next, more: rows.length === limit };
  }

  /** Identifiers of served events, for comparing copies. */
  async ids(q: ListQuery): Promise<{ ids: string[]; next: string; more: boolean }> {
    const limit = Math.min(Math.max(q.limit ?? 1000, 1), 5000);
    const w = this.where(q);
    // Transient events are never part of the lists used to compare copies (Section 3.7).
    const rows = await this.db.all<{ seq: number; id: string }>(`SELECT seq, id FROM hmp2_events WHERE ${w.sql} AND expires_at IS NULL ORDER BY seq LIMIT ?`, [...w.params, limit]);
    const next = rows.length > 0 ? String(rows[rows.length - 1]!.seq) : String(parseCursor(q.after));
    return { ids: rows.map((r) => r.id), next, more: rows.length === limit };
  }

  /** All identifiers in a scope, sorted, including withheld events and tombstones (what this node can account for). */
  async scopeIds(allKinds: readonly string[], segmentBits: number, segment: number): Promise<{ held: string[]; tombstoned: string[] }> {
    const kinds = allKinds.filter((k) => !v2.isTransientKind(k));
    if (kinds.length === 0) return { held: [], tombstoned: [] };
    const [lo, hi] = segmentRange(segmentBits, segment);
    const placeholders = kinds.map(() => "?").join(",");
    const rows = await this.db.all<{ id: string; withheld_reason: string | null }>(
      `SELECT id, withheld_reason FROM hmp2_events WHERE kind IN (${placeholders}) AND segment16 >= ? AND segment16 < ?`,
      [...kinds, lo, hi],
    );
    const held = rows.filter((r) => r.withheld_reason === null).map((r) => r.id);
    const tombstoned = rows.filter((r) => r.withheld_reason !== null).map((r) => r.id);
    return { held: held.sort(), tombstoned: tombstoned.sort() };
  }

  /** Deletes transient events whose expiry has passed (Section 3.7). Returns how many were deleted. */
  async purgeExpired(): Promise<number> {
    const r = await this.db.run("DELETE FROM hmp2_events WHERE expires_at IS NOT NULL AND expires_at <= ?", [iso(this.clock.now())]);
    return r.changes;
  }

  async stats(): Promise<StoreStats> {
    const totals = await this.db.first<{ events: number; bytes: number | null; withheld: number | null }>(
      "SELECT COUNT(*) AS events, SUM(bytes) AS bytes, SUM(CASE WHEN withheld_reason IS NULL THEN 0 ELSE 1 END) AS withheld FROM hmp2_events",
    );
    const tomb = await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM hmp2_tombstones");
    const kinds = await this.db.all<{ kind: string; n: number }>("SELECT kind, COUNT(*) AS n FROM hmp2_events GROUP BY kind ORDER BY kind");
    return {
      events: totals?.events ?? 0,
      bytes: totals?.bytes ?? 0,
      withheld: totals?.withheld ?? 0,
      tombstones: tomb?.n ?? 0,
      by_kind: Object.fromEntries(kinds.map((k) => [k.kind, k.n])),
    };
  }

  /** Every stored event row, in receive order, in pages (for export). */
  async *all(): AsyncIterable<EventRow> {
    let after = 0;
    for (;;) {
      const rows = await this.db.all<EventRow>("SELECT * FROM hmp2_events WHERE seq > ? ORDER BY seq LIMIT 500", [after]);
      // Transient events never enter archives (Section 3.7).
      for (const r of rows) if (!v2.isTransientKind(r.kind)) yield r;
      if (rows.length < 500) return;
      after = rows[rows.length - 1]!.seq;
    }
  }

  async tombstones(): Promise<v2.Tombstone[]> {
    const rows = await this.db.all<{ id: string; reason: v2.Tombstone["reason"]; by_id: string | null }>("SELECT id, reason, by_id FROM hmp2_tombstones ORDER BY id");
    return rows.map((r) => ({ id: r.id, reason: r.reason, by: r.by_id }));
  }
}
