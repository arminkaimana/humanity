/**
 * Public memories held on the device (SPECIFICATION Section 6.3, HMP-2 Section 10.2). A signed memory stays here for
 * the withdrawal window and reaches a relay only when the author publishes it. Deleting it during the hold withdraws
 * it completely: it never existed anywhere else. Secret keys are never stored here.
 */
import type { SqlDatabase } from "@humanity/database";
import * as v2 from "@humanity/protocol/v2";
import type { SubmitResult } from "./relay";

export const WITHDRAWAL_WINDOW_HOURS = 24;

export type HeldState = "held" | "published" | "refused";

export interface HeldMemory {
  id: string;
  network: string;
  signed: v2.SignedEvent<v2.MemoryBody>;
  created_at: string;
  hold_until: string;
  state: HeldState;
  relay: string | null;
  result: { status: number; code: string; message: string; at: string } | null;
}

/** Relay answers that the author can do something about by trying again later; the memory stays held. */
const TRANSIENT = new Set(["network", "moderation_unavailable", "rate_limited"]);

/** What a relay answer means for a held memory: published, refused for good, or still held (try again later). */
export function outcomeOf(r: SubmitResult): HeldState {
  if (r.ok) return "published";
  if (r.status === 0 || r.status === 429 || r.status >= 500 || TRANSIENT.has(r.code)) return "held";
  return "refused";
}

/** Relay error codes with a plain-language explanation in the app's languages. */
export const KNOWN_REFUSALS = ["difficulty_too_low", "created_in_future", "illegal_content", "sensitive_content", "moderation_unavailable", "rate_limited", "network_mismatch", "network", "submissions_closed", "too_large", "invalid_event", "kind_not_accepted"] as const;

export function holdUntil(now: Date, hours = WITHDRAWAL_WINDOW_HOURS): string {
  return new Date(now.getTime() + hours * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function isHeld(m: Pick<HeldMemory, "hold_until">, now: Date): boolean {
  return Date.parse(m.hold_until) > now.getTime();
}

interface Row {
  id: string;
  network: string;
  signed_json: string;
  created_at: string;
  hold_until: string;
  state: HeldState;
  relay: string | null;
  result_json: string | null;
}

const fromRow = (r: Row): HeldMemory => ({
  id: r.id,
  network: r.network,
  signed: JSON.parse(r.signed_json) as v2.SignedEvent<v2.MemoryBody>,
  created_at: r.created_at,
  hold_until: r.hold_until,
  state: r.state,
  relay: r.relay,
  result: r.result_json ? (JSON.parse(r.result_json) as HeldMemory["result"]) : null,
});

export class HeldStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Keeps a signed memory on the device. It is verified again first, so only valid events are ever held. */
  async hold(signed: v2.SignedEvent<v2.MemoryBody>, network: string): Promise<HeldMemory> {
    const r = v2.verifySignedEvent<v2.MemoryBody>(signed, network);
    if (!r.ok) throw new Error(`the signed memory does not verify: ${r.issues.map((i) => i.code).join(", ")}`);
    if (r.event.kind !== "memory") throw new Error("only memories are held");
    const at = this.now();
    const m: HeldMemory = { id: r.id, network, signed, created_at: signed.event.created_at, hold_until: holdUntil(at), state: "held", relay: null, result: null };
    await this.db.run("INSERT INTO held_memories (id, network, signed_json, created_at, hold_until, state) VALUES (?, ?, ?, ?, ?, 'held')", [m.id, network, JSON.stringify(signed), m.created_at, m.hold_until]);
    return m;
  }

  async list(): Promise<HeldMemory[]> {
    return (await this.db.all<Row>("SELECT * FROM held_memories ORDER BY created_at DESC, id")).map(fromRow);
  }

  async get(id: string): Promise<HeldMemory | null> {
    const r = await this.db.first<Row>("SELECT * FROM held_memories WHERE id = ?", [id]);
    return r ? fromRow(r) : null;
  }

  /** Removes the memory from the device. During the hold this withdraws it completely. */
  async remove(id: string): Promise<void> {
    await this.db.run("DELETE FROM held_memories WHERE id = ?", [id]);
  }

  /**
   * Sends a held memory to a relay. Publishing before the hold ends requires `early` (a separate, explicit
   * confirmation by the author). Network failures and temporary refusals leave the memory held.
   */
  async publish(id: string, relay: { baseUrl: string; submit(s: v2.SignedEvent): Promise<SubmitResult> }, opts: { early?: boolean } = {}): Promise<{ state: HeldState; result: SubmitResult }> {
    const m = await this.get(id);
    if (!m) throw new Error("not held on this device");
    if (m.state !== "held") throw new Error(`already ${m.state}`);
    if (isHeld(m, this.now()) && !opts.early) throw new Error("the withdrawal window has not ended; publishing early needs a separate confirmation");
    const result = await relay.submit(m.signed);
    const state = outcomeOf(result);
    const saved = { status: result.status, code: result.code, message: result.message.slice(0, 500), at: this.now().toISOString() };
    await this.db.run("UPDATE held_memories SET state = ?, relay = ?, result_json = ? WHERE id = ?", [state, relay.baseUrl, JSON.stringify(saved), id]);
    return { state, result };
  }
}
