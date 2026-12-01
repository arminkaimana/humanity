/**
 * Sealed letters in the network (HIP-0002, HMP-2 Section 4.8).
 *
 * Writing: the letter is encrypted on this device, signed with a fresh author key, held here for the withdrawal window
 * and then sent to a relay, from where Relays and Guardians copy it. The writer keeps a private record on this device:
 * the text, the letter codes, the time key K_t (to open early) and the letter's author key (to retract it).
 *
 * Receiving: a letter is found by its link or by its identifier and code. It is fetched from a relay, verified, and
 * kept on this device; before its date it waits here and opens by itself once the drand round is public.
 */
import type { SqlDatabase } from "@humanity/database";
import { generateKeyPair } from "@humanity/protocol";
import * as v2 from "@humanity/protocol/v2";
import { outcomeOf, holdUntil, isHeld, type HeldState } from "./held";
import type { EventLookup, SubmitResult } from "./relay";

export const LETTER_MIN_DAYS = 1;
export const LETTER_MAX_YEARS = 100;
/** Proof of work for a letter when the relay announces none (the node's default for kinds other than memories). */
export const DEFAULT_LETTER_DIFFICULTY = 8;

export type SealedState = HeldState | "retracted";

export interface SealedRecord {
  id: string;
  network: string;
  signed: v2.SignedEvent<v2.LetterBody>;
  recipient: string;
  body: string;
  open_at: string;
  codes: string[];
  time_key: string;
  author_secret: string;
  created_at: string;
  hold_until: string;
  state: SealedState;
  relay: string | null;
  result: { status: number; code: string; message: string; at: string } | null;
  opened_at: string | null;
}

export interface ReceivedRecord {
  id: string;
  network: string;
  signed: v2.SignedEvent<v2.LetterBody>;
  code: string;
  open_at: string;
  content: v2.LetterContent | null;
  added_at: string;
}

export type LetterDraftProblem = "empty" | "no_recipient" | "too_soon" | "too_far" | "too_long" | "recipient_too_long";

const codePoints = (s: string) => [...s].length;

/** What stops a letter from being sealed. An empty list means it can be sealed. */
export function checkLetterDraft(recipient: string, body: string, openAt: Date, now: Date): LetterDraftProblem[] {
  const out: LetterDraftProblem[] = [];
  const to = recipient.trim();
  if (!to) out.push("no_recipient");
  else if (codePoints(to) > v2.LETTER_LIMITS.maxToCodePoints) out.push("recipient_too_long");
  const text = body.trim();
  if (!text) out.push("empty");
  else if (codePoints(text) > v2.LETTER_LIMITS.maxBodyCodePoints || new TextEncoder().encode(text).length > v2.LETTER_LIMITS.maxBodyBytes) out.push("too_long");
  // At least the next calendar day, so a date chosen on a calendar (opening at the start of that day) is accepted.
  const earliest = new Date(now.getFullYear(), now.getMonth(), now.getDate() + LETTER_MIN_DAYS);
  if (openAt.getTime() < earliest.getTime()) out.push("too_soon");
  const max = new Date(now);
  max.setFullYear(max.getFullYear() + LETTER_MAX_YEARS);
  if (openAt.getTime() > max.getTime()) out.push("too_far");
  return out;
}

export function letterDifficulty(minDifficulty: Record<string, number>): number {
  const d = minDifficulty.letter ?? DEFAULT_LETTER_DIFFICULTY;
  return Math.min(Math.max(Math.floor(d), 0), 32);
}

/** The link a recipient opens: `humanity://letter/{event_id}#{code}` (HIP-0002 Section 4). */
export function letterLink(id: string, code: string): string {
  return `humanity://letter/${id}#${code}`;
}

/**
 * Finds a letter identifier and code in what the person pasted or typed: a link, or the identifier and the code
 * written apart (on paper, in a message). Returns null when either is missing.
 */
export function parseLetterReference(text: string): { id: string; code: string } | null {
  const id = /\b[0-9a-f]{64}\b/i.exec(text)?.[0]?.toLowerCase();
  if (!id) return null;
  const rest = text.replace(id, " ").replace(/humanity:\/\/letter\//gi, " ");
  // A code is 30 characters, possibly in groups separated by hyphens or spaces.
  for (const m of rest.matchAll(/[0-9A-Za-z][0-9A-Za-z\s-]{28,60}[0-9A-Za-z]/g)) {
    const code = v2.normalizeLetterCode(m[0]);
    if (code) return { id, code };
  }
  for (const m of rest.matchAll(/[0-9A-Za-z]{30}/g)) {
    const code = v2.normalizeLetterCode(m[0]);
    if (code) return { id, code };
  }
  return null;
}

export const isLetterSealed = (l: { open_at: string; opened_at?: string | null }, now: Date) => !l.opened_at && Date.parse(l.open_at) > now.getTime();

interface SealedRow {
  id: string;
  network: string;
  signed_json: string;
  recipient: string;
  body: string;
  open_at: string;
  codes_json: string;
  time_key: string;
  author_secret: string;
  created_at: string;
  hold_until: string;
  state: SealedState;
  relay: string | null;
  result_json: string | null;
  opened_at: string | null;
}

const fromSealedRow = (r: SealedRow): SealedRecord => ({
  id: r.id,
  network: r.network,
  signed: JSON.parse(r.signed_json) as v2.SignedEvent<v2.LetterBody>,
  recipient: r.recipient,
  body: r.body,
  open_at: r.open_at,
  codes: JSON.parse(r.codes_json) as string[],
  time_key: r.time_key,
  author_secret: r.author_secret,
  created_at: r.created_at,
  hold_until: r.hold_until,
  state: r.state,
  relay: r.relay,
  result: r.result_json ? (JSON.parse(r.result_json) as SealedRecord["result"]) : null,
  opened_at: r.opened_at,
});

const SEALED_COLUMNS = "id, network, signed_json, recipient, body, open_at, codes_json, time_key, author_secret, created_at, hold_until, state, relay, result_json, opened_at";

export interface SealInput {
  network: string;
  recipient: string;
  body: string;
  language: string;
  openAt: Date;
  /** The writer's own letter public key: the writer always gets a key slot. */
  writerKey: string;
  /** Letter codes to create for people without a key (at least one when there are no other recipients). */
  codes?: number;
  difficulty: number;
  timeLock: v2.TimeLock;
  onProgress?: (attempts: number) => void;
  signal?: { readonly aborted: boolean };
}

type Relay = { baseUrl: string; submit(s: v2.SignedEvent): Promise<SubmitResult> };

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export class SealedLettersStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Encrypts, signs and holds a letter on this device. Nothing leaves the device until it is published. */
  async seal(input: SealInput): Promise<SealedRecord> {
    const now = this.now();
    const problems = checkLetterDraft(input.recipient, input.body, input.openAt, now);
    if (problems.length) throw new Error(`letter not valid: ${problems.join(", ")}`);
    const content: v2.LetterContent = { to: input.recipient.trim(), from: null, body: input.body.trim(), language: input.language, written_at: stamp(now) };
    const sealed = await v2.sealLetter({ network: input.network, content, openAfter: input.openAt, recipientKeys: [input.writerKey], codes: input.codes ?? 1, timeLock: input.timeLock });
    const author = generateKeyPair();
    const { id, signed } = await v2.createEventAsync({ network: input.network, kind: "letter", body: sealed.body, difficulty: input.difficulty, createdAt: stamp(now) }, author.secretKey, author.publicKey, {
      chunk: 500,
      signal: input.signal,
      pause: (attempts) =>
        new Promise((resolve) => {
          input.onProgress?.(attempts);
          setTimeout(resolve, 0);
        }),
    });
    const check = v2.verifySignedEvent(signed, input.network);
    if (!check.ok) throw new Error(check.issues.map((i) => `${i.path} ${i.message}`).join("; "));
    const record: SealedRecord = {
      id,
      network: input.network,
      signed,
      recipient: content.to,
      body: content.body,
      open_at: sealed.body.open_after,
      codes: sealed.codes,
      time_key: sealed.timeKey,
      author_secret: author.secretKey,
      created_at: signed.event.created_at,
      hold_until: holdUntil(now),
      state: "held",
      relay: null,
      result: null,
      opened_at: null,
    };
    await this.db.run(`INSERT INTO sealed_letters (${SEALED_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'held', NULL, NULL, NULL)`, [
      record.id,
      record.network,
      JSON.stringify(signed),
      record.recipient,
      record.body,
      record.open_at,
      JSON.stringify(record.codes),
      record.time_key,
      record.author_secret,
      record.created_at,
      record.hold_until,
    ]);
    return record;
  }

  async list(): Promise<SealedRecord[]> {
    return (await this.db.all<SealedRow>(`SELECT ${SEALED_COLUMNS} FROM sealed_letters ORDER BY open_at, id`)).map(fromSealedRow);
  }

  async get(id: string): Promise<SealedRecord | null> {
    const r = await this.db.first<SealedRow>(`SELECT ${SEALED_COLUMNS} FROM sealed_letters WHERE id = ?`, [id]);
    return r ? fromSealedRow(r) : null;
  }

  /** Withdraws a letter that has not left this device. A published letter can only be retracted. */
  async withdraw(id: string): Promise<void> {
    const r = await this.get(id);
    if (!r) return;
    if (r.state === "published") throw new Error("the letter is already in the network; retract it instead");
    await this.db.run("DELETE FROM sealed_letters WHERE id = ?", [id]);
  }

  /** Letters whose withdrawal window has ended and that are still waiting to be sent. */
  async due(): Promise<SealedRecord[]> {
    const now = this.now();
    return (await this.list()).filter((r) => r.state === "held" && !isHeld(r, now));
  }

  /**
   * Sends a held letter to a relay. Before the withdrawal window ends this needs `early`, a separate confirmation.
   * Network failures and temporary refusals leave the letter held.
   */
  async publish(id: string, relay: Relay, opts: { early?: boolean } = {}): Promise<{ state: SealedState; result: SubmitResult }> {
    const r = await this.get(id);
    if (!r) throw new Error("not on this device");
    if (r.state !== "held") throw new Error(`already ${r.state}`);
    if (isHeld(r, this.now()) && !opts.early) throw new Error("the withdrawal window has not ended; sending early needs a separate confirmation");
    const result = await relay.submit(r.signed);
    const state = outcomeOf(result);
    await this.record(id, state, relay.baseUrl, result);
    return { state, result };
  }

  /**
   * Asks the network to stop keeping a published letter: a retraction signed with the letter's own author key. Holders
   * that follow the protocol stop serving it; copies already made elsewhere cannot be recalled.
   */
  async retract(id: string, relay: Relay, difficulty: number): Promise<SubmitResult> {
    const r = await this.get(id);
    if (!r) throw new Error("not on this device");
    if (r.state !== "published") throw new Error("only a published letter can be retracted");
    const author = r.signed.event.author;
    const body: v2.RetractionBody = { target: r.id, reason: "author_withdrawal", note: null };
    const { signed } = await v2.createEventAsync({ network: r.network, kind: "retraction", body, difficulty, createdAt: stamp(this.now()) }, r.author_secret, author);
    const result = await relay.submit(signed);
    if (result.ok) await this.record(id, "retracted", relay.baseUrl, result);
    return result;
  }

  /** Shows the writer's own letter before its date. Recorded, so the app can say it was opened early. */
  async openEarly(id: string): Promise<void> {
    await this.db.run("UPDATE sealed_letters SET opened_at = ? WHERE id = ? AND opened_at IS NULL", [this.now().toISOString(), id]);
  }

  private async record(id: string, state: SealedState, relay: string, result: SubmitResult): Promise<void> {
    const saved = { status: result.status, code: result.code, message: result.message.slice(0, 500), at: this.now().toISOString() };
    await this.db.run("UPDATE sealed_letters SET state = ?, relay = ?, result_json = ? WHERE id = ?", [state, relay, JSON.stringify(saved), id]);
  }
}

export type ReceiveProblem = "not_found" | "withheld" | "invalid" | "not_a_letter" | "wrong_code";

export class ReceiveError extends Error {
  constructor(readonly problem: ReceiveProblem) {
    super(problem);
    this.name = "ReceiveError";
  }
}

interface ReceivedRow {
  id: string;
  network: string;
  signed_json: string;
  code: string;
  open_at: string;
  content_json: string | null;
  added_at: string;
}

const fromReceivedRow = (r: ReceivedRow): ReceivedRecord => ({
  id: r.id,
  network: r.network,
  signed: JSON.parse(r.signed_json) as v2.SignedEvent<v2.LetterBody>,
  code: r.code,
  open_at: r.open_at,
  content: r.content_json ? (JSON.parse(r.content_json) as v2.LetterContent) : null,
  added_at: r.added_at,
});

export class ReceivedLettersStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /**
   * Fetches a letter by identifier, checks that the code opens one of its slots, keeps it on this device, and opens it
   * if its date has come. A letter that is not yet due waits here.
   */
  async receive(relay: { info(): Promise<{ network: string }>; lookup(id: string): Promise<EventLookup> }, id: string, code: string, timeLock: v2.TimeLock): Promise<ReceivedRecord> {
    const normalized = v2.normalizeLetterCode(code);
    if (!normalized) throw new ReceiveError("wrong_code");
    const existing = await this.get(id);
    if (existing) return (await this.tryOpen(existing, timeLock)) ?? existing;
    const found = await relay.lookup(id);
    if (found.state !== "ok") throw new ReceiveError(found.state === "not_found" ? "not_found" : found.state === "withheld" ? "withheld" : "invalid");
    if (found.event.kind !== "letter") throw new ReceiveError("not_a_letter");
    const { network } = await relay.info();
    const body = found.event.body as v2.LetterBody;
    try {
      v2.unwrapLetterSlot(body, { code: normalized });
    } catch {
      throw new ReceiveError("wrong_code");
    }
    const record: ReceivedRecord = { id, network, signed: found.signed as v2.SignedEvent<v2.LetterBody>, code: normalized, open_at: body.open_after, content: null, added_at: this.now().toISOString() };
    await this.db.run("INSERT OR IGNORE INTO received_letters (id, network, signed_json, code, open_at, content_json, added_at) VALUES (?, ?, ?, ?, ?, NULL, ?)", [record.id, record.network, JSON.stringify(record.signed), record.code, record.open_at, record.added_at]);
    return (await this.tryOpen(record, timeLock)) ?? record;
  }

  async list(): Promise<ReceivedRecord[]> {
    return (await this.db.all<ReceivedRow>("SELECT * FROM received_letters ORDER BY open_at, id")).map(fromReceivedRow);
  }

  async get(id: string): Promise<ReceivedRecord | null> {
    const r = await this.db.first<ReceivedRow>("SELECT * FROM received_letters WHERE id = ?", [id]);
    return r ? fromReceivedRow(r) : null;
  }

  async remove(id: string): Promise<void> {
    await this.db.run("DELETE FROM received_letters WHERE id = ?", [id]);
  }

  /** Opens every waiting letter whose date has come. Returns how many opened. */
  async openDue(timeLock: v2.TimeLock): Promise<number> {
    const now = this.now();
    let opened = 0;
    for (const r of await this.list()) {
      if (r.content || Date.parse(r.open_at) > now.getTime()) continue;
      if (await this.tryOpen(r, timeLock)) opened++;
    }
    return opened;
  }

  /** Returns the opened record, or null while the letter cannot be opened yet. */
  private async tryOpen(r: ReceivedRecord, timeLock: v2.TimeLock): Promise<ReceivedRecord | null> {
    if (r.content) return r;
    if (Date.parse(r.open_at) > this.now().getTime()) return null;
    try {
      const content = await v2.openLetter(r.signed.event.body, r.network, { code: r.code }, timeLock);
      await this.db.run("UPDATE received_letters SET content_json = ? WHERE id = ?", [JSON.stringify(content), r.id]);
      return { ...r, content };
    } catch (e) {
      if (e instanceof v2.LetterError && e.code === "time_locked") return null;
      throw e;
    }
  }
}
