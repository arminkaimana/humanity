/** Building the public memory body from the writing form, with the protocol's limits (HMP-2 Section 4.1). */
import * as v2 from "@humanity/protocol/v2";

export type Identity = "anonymous" | "pseudonym" | "self_declared_name";
export type Authorship = "human" | "ai_assisted" | "undisclosed";
export type RecipientChoice = { type: "next_generation" } | { type: "all_future_generations" } | { type: "future_year"; year: string };

export const CATEGORIES = ["personal_memories", "life_lessons", "love_and_family", "hopes_for_the_future", "warnings", "philosophy", "culture_and_traditions", "scientific_knowledge", "everyday_life", "historical_observations", "questions_for_future_generations", "other"] as const;
export const LANGUAGES = ["en", "es", "ru", "zh", "hi", "ar", "fr", "pt", "bn", "de", "ja", "uk", "it", "tr", "ko", "fa", "pl", "nl", "id", "sw", "he"] as const;

export interface Draft {
  content: string;
  language: string;
  recipient: RecipientChoice;
  category: (typeof CATEGORIES)[number];
  identity: Identity;
  name: string;
  authorship: Authorship;
  note: string;
}

export type DraftProblem = "too_short" | "too_long" | "too_large" | "year_invalid" | "year_not_future" | "name_required" | "name_too_long" | "note_too_long" | "language_invalid";

export function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n").normalize("NFC").trim();
}

const oneLine = (s: string) => normalizeText(s).replace(/\s+/g, " ");

export function codePoints(text: string): number {
  let n = 0;
  for (const _ of text) n++;
  return n;
}

export function emptyDraft(language: string): Draft {
  return { content: "", language, recipient: { type: "next_generation" }, category: "hopes_for_the_future", identity: "anonymous", name: "", authorship: "human", note: "" };
}

/** Problems that prevent signing, in the order the form shows them. An empty list means the draft can be reviewed. */
export function checkDraft(d: Draft, currentYear: number): DraftProblem[] {
  const out: DraftProblem[] = [];
  const content = normalizeText(d.content);
  const n = codePoints(content);
  if (n < v2.V2_LIMITS.minContentCodePoints) out.push("too_short");
  if (n > v2.V2_LIMITS.maxContentCodePoints) out.push("too_long");
  if (new TextEncoder().encode(content).length > v2.V2_LIMITS.maxContentBytes) out.push("too_large");
  if (!/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/.test(d.language) || d.language.length > 35) out.push("language_invalid");
  if (d.recipient.type === "future_year") {
    const raw = d.recipient.year.trim();
    if (!/^\d{1,5}$/.test(raw)) out.push("year_invalid");
    else if (Number(raw) <= currentYear) out.push("year_not_future");
  }
  if (d.identity !== "anonymous") {
    const name = oneLine(d.name);
    if (name.length === 0) out.push("name_required");
    else if (codePoints(name) > v2.V2_LIMITS.maxDisplayNameCodePoints) out.push("name_too_long");
  }
  if (codePoints(normalizeText(d.note)) > v2.V2_LIMITS.maxContextNoteCodePoints) out.push("note_too_long");
  return out;
}

/** The exact body that will be signed. Call only when checkDraft returned no problems. */
export function memoryBody(d: Draft): v2.MemoryBody {
  const note = normalizeText(d.note);
  return {
    language: d.language,
    display_name: d.identity === "anonymous" ? null : oneLine(d.name),
    identity_type: d.identity,
    authorship: d.authorship,
    assisted_by: null,
    origin: null,
    recipient: d.recipient.type === "future_year" ? { type: "future_year", year: Number(d.recipient.year.trim()) } : { type: d.recipient.type, year: null },
    category: d.category,
    content: normalizeText(d.content),
    context_note: note || null,
    lineage: null,
  } as v2.MemoryBody;
}

/** Proof of work for a memory: the relay's announced minimum, never below zero or above the protocol maximum. */
export function memoryDifficulty(minDifficulty: Record<string, number>): number {
  const d = minDifficulty.memory ?? v2.RECOMMENDED_MEMORY_DIFFICULTY;
  return Math.min(Math.max(Math.floor(d), 0), 32);
}

/**
 * Signs a memory on the device with proof of work computed in small chunks, so the interface stays responsive.
 * The result is verified before it is returned.
 */
export async function signMemory(
  network: string,
  body: v2.MemoryBody,
  key: v2.KeyPair,
  difficulty: number,
  opts: { onProgress?: (attempts: number) => void; signal?: { readonly aborted: boolean } } = {},
): Promise<{ id: string; signed: v2.SignedEvent<v2.MemoryBody> }> {
  const r = await v2.createEventAsync({ network, kind: "memory", body, difficulty }, key.secretKey, key.publicKey, {
    chunk: 500,
    signal: opts.signal,
    pause: (attempts) =>
      new Promise((resolve) => {
        opts.onProgress?.(attempts);
        setTimeout(resolve, 0);
      }),
  });
  const check = v2.verifySignedEvent(r.signed, network);
  if (!check.ok) throw new Error(check.issues.map((i) => `${i.path} ${i.message}`).join("; "));
  return r;
}
