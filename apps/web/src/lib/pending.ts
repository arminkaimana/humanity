/**
 * Memories held on this device (HMP-2 Section 10.2): a signed event stays in this browser's storage for the
 * withdrawal window and is sent to a relay only when the author publishes it. Deleting it withdraws it completely.
 * Only public data is stored here; secret keys are never stored by the website.
 */
import type { v2 } from "../relay";

export interface PendingMemory {
  id: string;
  signed: v2.SignedEvent;
  created_at: string;
  hold_until: string;
  state: "held" | "published" | "refused";
  result: { status: number; code: string; message: string; at: string } | null;
}

const KEY = "humanity.hmp2.pending";
export const WITHDRAWAL_WINDOW_HOURS = 24;

export function loadPending(): PendingMemory[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as PendingMemory[]) : [];
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function save(list: PendingMemory[]): void {
  localStorage.setItem(KEY, JSON.stringify(list));
}

export function addPending(p: PendingMemory): void {
  save([p, ...loadPending().filter((x) => x.id !== p.id)]);
}

export function updatePending(id: string, patch: Partial<PendingMemory>): void {
  save(loadPending().map((x) => (x.id === id ? { ...x, ...patch } : x)));
}

export function removePending(id: string): void {
  save(loadPending().filter((x) => x.id !== id));
}

export function isHeld(p: PendingMemory, now = Date.now()): boolean {
  return Date.parse(p.hold_until) > now;
}

export function holdUntil(hours = WITHDRAWAL_WINDOW_HOURS, now = Date.now()): string {
  return new Date(now + hours * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
}
