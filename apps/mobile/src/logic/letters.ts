/**
 * Private letters to the future (SPECIFICATION Section 9). A letter is sealed on this device until the date its writer
 * chose; before then the app shows only who it is for and when it opens. Opening early is possible after a
 * confirmation, because the letter belongs to its writer. Letters never become HMP events and are never sent anywhere.
 */
import type { SqlDatabase } from "@humanity/database";

export interface Letter {
  id: string;
  recipient: string;
  body: string;
  created_at: string;
  open_at: string;
  opened_at: string | null;
}

export const LETTER_MIN_DAYS = 1;
export const LETTER_MAX_YEARS = 100;

export type LetterProblem = "empty" | "no_recipient" | "too_soon" | "too_far";

export function checkLetter(recipient: string, body: string, openAt: Date, now: Date): LetterProblem[] {
  const problems: LetterProblem[] = [];
  if (!recipient.trim()) problems.push("no_recipient");
  if (!body.trim()) problems.push("empty");
  if (openAt.getTime() < now.getTime() + LETTER_MIN_DAYS * 86_400_000 - 60_000) problems.push("too_soon");
  const max = new Date(now);
  max.setFullYear(max.getFullYear() + LETTER_MAX_YEARS);
  if (openAt.getTime() > max.getTime()) problems.push("too_far");
  return problems;
}

/** A letter is sealed until its date, unless its writer opened it early. */
export function isSealed(l: Pick<Letter, "open_at" | "opened_at">, now: Date): boolean {
  return l.opened_at === null && now.getTime() < Date.parse(l.open_at);
}

/** A date `years` years after `from`, at the start of that day in local time. */
export function yearsFrom(from: Date, years: number): Date {
  const d = new Date(from.getFullYear() + years, from.getMonth(), from.getDate());
  return d;
}

export class LettersStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  ) {}

  /** Letters ready to read first, then sealed ones by the date they open. */
  async list(): Promise<Letter[]> {
    const rows = await this.db.all<Letter>("SELECT id, recipient, body, created_at, open_at, opened_at FROM letters ORDER BY open_at, id");
    const now = this.now();
    return [...rows.filter((l) => !isSealed(l, now)).reverse(), ...rows.filter((l) => isSealed(l, now))];
  }

  async create(recipient: string, body: string, openAt: Date): Promise<Letter> {
    const problems = checkLetter(recipient, body, openAt, this.now());
    if (problems.length) throw new Error(`letter not valid: ${problems.join(", ")}`);
    const letter: Letter = { id: this.newId(), recipient: recipient.trim(), body, created_at: this.now().toISOString(), open_at: openAt.toISOString(), opened_at: null };
    await this.db.run("INSERT INTO letters (id, recipient, body, created_at, open_at, opened_at) VALUES (?, ?, ?, ?, ?, NULL)", [letter.id, letter.recipient, letter.body, letter.created_at, letter.open_at]);
    return letter;
  }

  /** Opens a letter before its date. Recorded, so the app can say it was opened early. */
  async openEarly(id: string): Promise<void> {
    await this.db.run("UPDATE letters SET opened_at = ? WHERE id = ? AND opened_at IS NULL", [this.now().toISOString(), id]);
  }

  async remove(id: string): Promise<void> {
    await this.db.run("DELETE FROM letters WHERE id = ?", [id]);
  }

  async all(): Promise<Letter[]> {
    return this.db.all<Letter>("SELECT id, recipient, body, created_at, open_at, opened_at FROM letters ORDER BY created_at, id");
  }

  /** Adds letters from a transfer; letters already present (same identifier) are kept as they are. */
  async addAll(letters: Letter[]): Promise<number> {
    let added = 0;
    for (const l of letters) {
      const r = await this.db.run("INSERT OR IGNORE INTO letters (id, recipient, body, created_at, open_at, opened_at) VALUES (?, ?, ?, ?, ?, ?)", [l.id, l.recipient, l.body, l.created_at, l.open_at, l.opened_at]);
      added += r.changes;
    }
    return added;
  }
}
