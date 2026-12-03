/**
 * Interpretation of relations between valid events (HMP-2 Sections 3.5, 4.2, 4.3).
 *
 * None of this affects validity. Readers use it to show author-chain forks, rotation conflicts, applicable
 * retractions and events signed after a declared compromise. Results are deterministic and sorted so that
 * independent implementations produce identical reports.
 */

import type { Event, KeyRotationBody, RetractionBody } from "./event.js";

export interface Interpretation {
  /** Two or more events with the same author and the same non-null prev. */
  forks: { author: string; prev: string; ids: string[] }[];
  /** A key rotated to more than one new key. */
  rotation_conflicts: { key: string; new_keys: string[] }[];
  /** Every retraction and whether it applies to its target. */
  retractions: { id: string; target: string; status: "applies" | "not_author" | "target_unknown" }[];
  /** Events whose prev names an event by an unrelated key. */
  invalid_prev: { id: string; prev: string }[];
  /** Events signed by a key after the compromise time its own rotation declared. */
  after_compromise: { id: string; key: string }[];
}

function byString<T>(key: (t: T) => string): (a: T, b: T) => number {
  return (a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
}

/**
 * Succession through key rotations: a key's successor is its rotation target when it rotated to exactly one new key.
 * Conflicting rotations give no successor (Section 4.3).
 */
export function succession(rotations: Iterable<Pick<Event, "author" | "kind" | "body">>): (key: string, later: string) => boolean {
  const targets = new Map<string, Set<string>>();
  for (const e of rotations) {
    if (e.kind !== "key_rotation") continue;
    const b = e.body as KeyRotationBody;
    if (!targets.has(e.author)) targets.set(e.author, new Set());
    targets.get(e.author)!.add(b.new_key);
  }
  const successor = (key: string): string | null => {
    const s = targets.get(key);
    return s && s.size === 1 ? [...s][0]! : null;
  };
  return (key, later) => {
    const seen = new Set<string>();
    let k: string | null = key;
    while (k !== null && !seen.has(k)) {
      if (k === later) return true;
      seen.add(k);
      k = successor(k);
    }
    return false;
  };
}

export function interpretEvents(events: ReadonlyMap<string, Event>): Interpretation {
  const ids = [...events.keys()].sort();

  // Rotations: key -> distinct new keys; compromise times per key (earliest declared).
  const rotations = new Map<string, Set<string>>();
  const compromisedSince = new Map<string, string>();
  for (const id of ids) {
    const e = events.get(id)!;
    if (e.kind !== "key_rotation") continue;
    const b = e.body as KeyRotationBody;
    if (!rotations.has(e.author)) rotations.set(e.author, new Set());
    rotations.get(e.author)!.add(b.new_key);
    if (b.reason === "compromise" && b.compromised_since !== null) {
      const prev = compromisedSince.get(e.author);
      if (prev === undefined || b.compromised_since < prev) compromisedSince.set(e.author, b.compromised_since);
    }
  }
  const successor = (key: string): string | null => {
    const s = rotations.get(key);
    return s && s.size === 1 ? [...s][0]! : null;
  };
  /** True when `later` is `key` or reachable from it through unique rotations. */
  const isSameOrSuccessor = (key: string, later: string): boolean => {
    const seen = new Set<string>();
    let k: string | null = key;
    while (k !== null && !seen.has(k)) {
      if (k === later) return true;
      seen.add(k);
      k = successor(k);
    }
    return false;
  };

  const rotation_conflicts = [...rotations.entries()]
    .filter(([, s]) => s.size > 1)
    .map(([key, s]) => ({ key, new_keys: [...s].sort() }))
    .sort(byString((x) => x.key));

  const chains = new Map<string, string[]>();
  const invalid_prev: Interpretation["invalid_prev"] = [];
  const retractions: Interpretation["retractions"] = [];
  const after_compromise: Interpretation["after_compromise"] = [];
  for (const id of ids) {
    const e = events.get(id)!;
    if (e.prev !== null) {
      const k = `${e.author} ${e.prev}`;
      if (!chains.has(k)) chains.set(k, []);
      chains.get(k)!.push(id);
      const p = events.get(e.prev);
      if (p && !isSameOrSuccessor(p.author, e.author)) invalid_prev.push({ id, prev: e.prev });
    }
    if (e.kind === "retraction") {
      const target = (e.body as RetractionBody).target;
      const t = events.get(target);
      const status = !t ? "target_unknown" : isSameOrSuccessor(t.author, e.author) ? "applies" : "not_author";
      retractions.push({ id, target, status });
    }
    const since = compromisedSince.get(e.author);
    if (since !== undefined && e.created_at > since && e.kind !== "key_rotation") after_compromise.push({ id, key: e.author });
  }
  const forks = [...chains.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([k, list]) => {
      const [author, prev] = k.split(" ") as [string, string];
      return { author, prev, ids: list.sort() };
    })
    .sort((a, b) => (a.author !== b.author ? (a.author < b.author ? -1 : 1) : a.prev < b.prev ? -1 : a.prev > b.prev ? 1 : 0));
  return { forks, rotation_conflicts, retractions, invalid_prev, after_compromise };
}

/**
 * Claimed time versus proven time (Section 7.1): a claimed created_at more than two hours after the proven
 * Bitcoin time is inconsistent. Both are RFC 3339 UTC strings.
 */
export function claimedTimeAfterProof(createdAt: string, provenAt: string): boolean {
  return Date.parse(createdAt) - Date.parse(provenAt) > 2 * 60 * 60 * 1000;
}
