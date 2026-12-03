/**
 * Memories and authors a person chose not to see in Explore, and reports to the official relay's maintainers (store
 * requirements for user-generated content). Hidden items are kept only on this device; nothing is sent anywhere.
 */
import type { SettingsStore } from "./settings";

export interface Hidden {
  memories: string[];
  /** key_id of author keys, 64 hex characters. */
  authors: string[];
}

const KEY = "explore.hidden";

export async function loadHidden(settings: SettingsStore): Promise<Hidden> {
  const h = await settings.get<Partial<Hidden>>(KEY, {});
  return { memories: Array.isArray(h.memories) ? h.memories : [], authors: Array.isArray(h.authors) ? h.authors : [] };
}

async function update(settings: SettingsStore, f: (h: Hidden) => Hidden): Promise<Hidden> {
  const next = f(await loadHidden(settings));
  await settings.set(KEY, next);
  return next;
}

export const hideMemory = (s: SettingsStore, id: string) => update(s, (h) => ({ ...h, memories: [...new Set([...h.memories, id])] }));
export const hideAuthor = (s: SettingsStore, keyId: string) => update(s, (h) => ({ ...h, authors: [...new Set([...h.authors, keyId])] }));
export const clearHidden = (s: SettingsStore) => update(s, () => ({ memories: [], authors: [] }));

export function isHidden(h: Hidden, id: string, authorKeyId: string): boolean {
  return h.memories.includes(id) || h.authors.includes(authorKeyId);
}

/** Where reports go: the official relay's maintainers, through the repository's issue tracker. */
export const REPORT_BASE = "https://github.com/arminkaimana/humanity/issues/new";

/** A prefilled report that names only public facts: the memory identifier and its network. */
export function reportUrl(id: string, network: string): string {
  const title = `Report memory ${id.slice(0, 16)}`;
  const body = `Memory: ${id}\nNetwork: ${network}\n\nWhat is wrong with it (illegal content, personal data about someone, harassment, spam, other):\n\n`;
  return `${REPORT_BASE}?labels=report&title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
