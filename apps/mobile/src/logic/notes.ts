/** Private notes. They never become HMP events; if the person turns it on, they are also kept encrypted in their own cloud (cloudNotes.ts). */
import type { SqlDatabase } from "@humanity/database";

export interface Note {
  id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export const NOTE_EXPORT_FORMAT = "humanity-notes-1";

export function searchText(title: string, body: string): string {
  return `${title}\n${body}`.normalize("NFC").toLocaleLowerCase();
}

function likePattern(query: string): string {
  return `%${query.normalize("NFC").toLocaleLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

export class NotesStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly now: () => Date = () => new Date(),
    private readonly newId: () => string = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
  ) {}

  async list(query = ""): Promise<Note[]> {
    const terms = query.trim().split(/\s+/).filter(Boolean);
    const where = terms.map(() => "search_text LIKE ? ESCAPE '\\'").join(" AND ");
    return this.db.all<Note>(
      `SELECT id, title, body, created_at, updated_at FROM notes ${where ? `WHERE ${where}` : ""} ORDER BY updated_at DESC, id`,
      terms.map(likePattern),
    );
  }

  async get(id: string): Promise<Note | null> {
    return this.db.first<Note>("SELECT id, title, body, created_at, updated_at FROM notes WHERE id = ?", [id]);
  }

  async create(title: string, body: string): Promise<Note> {
    const at = this.now().toISOString();
    const note: Note = { id: this.newId(), title: title.trim(), body, created_at: at, updated_at: at };
    await this.db.run("INSERT INTO notes (id, title, body, search_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [note.id, note.title, note.body, searchText(note.title, body), at, at]);
    return note;
  }

  async update(id: string, title: string, body: string): Promise<void> {
    await this.db.run("UPDATE notes SET title = ?, body = ?, search_text = ?, updated_at = ? WHERE id = ?", [title.trim(), body, searchText(title.trim(), body), this.now().toISOString(), id]);
  }

  /** Deletes a note. A tombstone remains so that the deletion also reaches the person's cloud and other devices. */
  async remove(id: string): Promise<void> {
    await this.db.run("DELETE FROM notes WHERE id = ?", [id]);
    await this.db.run("INSERT INTO note_tombstones (id, deleted_at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET deleted_at = excluded.deleted_at", [id, this.now().toISOString()]);
  }

  /** Every note as plain JSON that any program can read. */
  async exportJson(): Promise<string> {
    const notes = await this.list();
    return JSON.stringify({ format: NOTE_EXPORT_FORMAT, exported_at: this.now().toISOString(), notes }, null, 2) + "\n";
  }

  /** Every note as Markdown, newest first. */
  async exportMarkdown(): Promise<string> {
    const notes = await this.list();
    return notes.map((n) => `# ${n.title || "Untitled"}\n\n_${n.updated_at}_\n\n${n.body.trim()}\n`).join("\n---\n\n");
  }

  /** Adds notes from an export made by this app. Notes already present (same identifier) are kept as they are. */
  async importJson(text: string): Promise<number> {
    const data = JSON.parse(text) as { format?: unknown; notes?: unknown };
    if (data.format !== NOTE_EXPORT_FORMAT || !Array.isArray(data.notes)) throw new Error("not a HUMANITY notes export");
    let added = 0;
    for (const raw of data.notes as Partial<Note>[]) {
      if (typeof raw.id !== "string" || typeof raw.title !== "string" || typeof raw.body !== "string" || typeof raw.created_at !== "string" || typeof raw.updated_at !== "string") continue;
      const r = await this.db.run("INSERT OR IGNORE INTO notes (id, title, body, search_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [raw.id, raw.title, raw.body, searchText(raw.title, raw.body), raw.created_at, raw.updated_at]);
      added += r.changes;
    }
    return added;
  }
}
