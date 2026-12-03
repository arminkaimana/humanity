import { describe, expect, it } from "vitest";
import { NotesStore } from "../src/logic/notes";
import { preparePersonal } from "../src/logic/schema";
import { memoryDb } from "./helpers";

async function store() {
  const db = memoryDb();
  await preparePersonal(db);
  let t = Date.parse("2026-11-30T12:00:00Z");
  let n = 0;
  return new NotesStore(db, () => new Date((t += 1000)), () => `note-${++n}`);
}

describe("private notes", () => {
  it("creates, edits, lists newest first and deletes", async () => {
    const s = await store();
    const a = await s.create("Groceries", "bread, milk");
    const b = await s.create("Ideas", "a letter to my grandchildren");
    expect((await s.list()).map((x) => x.id)).toEqual([b.id, a.id]);
    await s.update(a.id, "Groceries ", "bread, milk, apples");
    expect((await s.list())[0]!.id).toBe(a.id);
    expect((await s.get(a.id))!.title).toBe("Groceries");
    await s.remove(b.id);
    expect((await s.list()).map((x) => x.id)).toEqual([a.id]);
  });

  it("searches case-insensitively across title and body, in any script, with every term", async () => {
    const s = await store();
    await s.create("Письмо", "Для моих внуков");
    await s.create("Recetas", "La sopa de la Abuela");
    await s.create("100% sure", "under_score");
    expect((await s.list("ВНУКОВ")).map((n) => n.title)).toEqual(["Письмо"]);
    expect((await s.list("abuela sopa")).map((n) => n.title)).toEqual(["Recetas"]);
    expect((await s.list("abuela внуков")).length).toBe(0);
    // LIKE wildcards are matched literally.
    expect((await s.list("%")).map((n) => n.title)).toEqual(["100% sure"]);
    expect((await s.list("_")).map((n) => n.title)).toEqual(["100% sure"]);
  });

  it("exports to JSON and Markdown and imports the JSON export without duplicates", async () => {
    const s = await store();
    await s.create("One", "first");
    await s.create("", "second");
    const json = await s.exportJson();
    const parsed = JSON.parse(json) as { format: string; notes: unknown[] };
    expect(parsed.format).toBe("humanity-notes-1");
    expect(parsed.notes).toHaveLength(2);
    expect(await s.exportMarkdown()).toContain("# Untitled");
    const other = await store();
    expect(await other.importJson(json)).toBe(2);
    expect(await other.importJson(json)).toBe(0);
    await expect(other.importJson('{"format":"x","notes":[]}')).rejects.toThrow();
  });

  it("never creates HMP events: the personal database has no event tables", async () => {
    const db = memoryDb();
    await preparePersonal(db);
    const tables = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")).map((r) => r.name);
    expect(tables.some((t) => t.startsWith("hmp2_"))).toBe(false);
  });
});
