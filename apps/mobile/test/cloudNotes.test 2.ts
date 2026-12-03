import { describe, expect, it } from "vitest";
import { randomBytes } from "@noble/hashes/utils.js";
import { CloudNotesError, createVault, newRecoveryCode, openVault, syncNotes, formatRecoveryCode, type CloudFolder } from "../src/logic/cloudNotes";
import { NotesStore } from "../src/logic/notes";
import { preparePersonal } from "../src/logic/schema";
import { memoryDb } from "./helpers";

/** A cloud folder in memory, like iCloud's or Google Drive's app folder. */
class MemoryFolder implements CloudFolder {
  files = new Map<string, string>();
  async list() {
    return [...this.files.keys()];
  }
  async read(name: string) {
    return this.files.get(name) ?? null;
  }
  async write(name: string, text: string) {
    this.files.set(name, text);
  }
  async remove(name: string) {
    this.files.delete(name);
  }
}

async function phone(start = "2026-12-01T10:00:00.000Z") {
  const db = memoryDb();
  await preparePersonal(db);
  let clock = new Date(start);
  let n = 0;
  const notes = new NotesStore(db, () => clock, () => `note-${Math.random().toString(36).slice(2, 8)}-${++n}`);
  return { db, notes, tick: (ms = 1000) => (clock = new Date(clock.getTime() + ms)), now: () => clock };
}

describe("notes in the cloud", () => {
  it("keeps only ciphertext in the cloud and restores everything on a new phone with the recovery code", async () => {
    const cloud = new MemoryFolder();
    const a = await phone();
    const key = randomBytes(32);
    const code = newRecoveryCode();
    await createVault(cloud, key, code);
    await a.notes.create("Groceries", "Milk, bread, and the secret recipe.");
    a.tick();
    await a.notes.create("Ideas", "Write to grandmother.");
    expect(await syncNotes(a.db, cloud, key)).toMatchObject({ uploaded: 2 });

    const everything = [...cloud.files.values()].join("\n");
    expect(everything).not.toContain("Groceries");
    expect(everything).not.toContain("secret recipe");

    // The phone is lost. A new one has only the cloud account and the code written on paper.
    const b = await phone();
    await expect(openVault(cloud, newRecoveryCode())).rejects.toBeInstanceOf(CloudNotesError);
    const recovered = await openVault(cloud, formatRecoveryCode(code).toLowerCase());
    expect(recovered).toEqual(key);
    expect(await syncNotes(b.db, cloud, recovered)).toMatchObject({ downloaded: 2 });
    expect((await b.notes.list()).map((n) => n.title).sort()).toEqual(["Groceries", "Ideas"]);
    expect((await b.notes.list("recipe"))[0]!.title).toBe("Groceries");
    await expect(createVault(cloud, randomBytes(32), newRecoveryCode())).rejects.toMatchObject({ code: "vault_exists" });
  });

  it("carries edits and deletions between two phones", async () => {
    const cloud = new MemoryFolder();
    const key = randomBytes(32);
    const a = await phone();
    const b = await phone();
    const n = await a.notes.create("Plan", "First version");
    await syncNotes(a.db, cloud, key);
    await syncNotes(b.db, cloud, key);

    b.tick(5000);
    await b.notes.update(n.id, "Plan", "Edited on the second phone");
    await syncNotes(b.db, cloud, key);
    expect(await syncNotes(a.db, cloud, key)).toMatchObject({ downloaded: 1 });
    expect((await a.notes.get(n.id))!.body).toBe("Edited on the second phone");

    a.tick(10000);
    await a.notes.remove(n.id);
    await syncNotes(a.db, cloud, key);
    expect(await syncNotes(b.db, cloud, key)).toMatchObject({ deleted: 1 });
    expect(await b.notes.get(n.id)).toBeNull();
    // Nothing more to do on either side.
    expect(await syncNotes(a.db, cloud, key)).toEqual({ uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, unreadable: 0 });
    expect(await syncNotes(b.db, cloud, key)).toEqual({ uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, unreadable: 0 });
  });

  it("keeps both versions when a note changed on two phones, and an edit wins over a deletion", async () => {
    const cloud = new MemoryFolder();
    const key = randomBytes(32);
    const a = await phone();
    const b = await phone();
    const n = await a.notes.create("Shared", "Original");
    const m = await a.notes.create("Other", "Original");
    await syncNotes(a.db, cloud, key);
    await syncNotes(b.db, cloud, key);

    a.tick(1000);
    await a.notes.update(n.id, "Shared", "From phone A");
    b.tick(2000);
    await b.notes.update(n.id, "Shared", "From phone B");
    await syncNotes(a.db, cloud, key);
    expect(await syncNotes(b.db, cloud, key)).toMatchObject({ conflicts: 1 });
    const bodies = (await b.notes.list()).filter((x) => x.title === "Shared").map((x) => x.body).sort();
    expect(bodies).toEqual(["From phone A", "From phone B"]);
    await syncNotes(b.db, cloud, key);
    await syncNotes(a.db, cloud, key);
    expect((await a.notes.list()).filter((x) => x.title === "Shared").map((x) => x.body).sort()).toEqual(["From phone A", "From phone B"]);

    // Deleted on A, edited on B at the same time: the edit survives.
    a.tick(1000);
    await a.notes.remove(m.id);
    b.tick(1000);
    await b.notes.update(m.id, "Other", "Still needed");
    await syncNotes(a.db, cloud, key);
    await syncNotes(b.db, cloud, key);
    await syncNotes(a.db, cloud, key);
    expect((await a.notes.get(m.id))!.body).toBe("Still needed");
  });

  it("ignores files it cannot decrypt and never trusts a file renamed to another note", async () => {
    const cloud = new MemoryFolder();
    const key = randomBytes(32);
    const a = await phone();
    const x = await a.notes.create("X", "x");
    const y = await a.notes.create("Y", "y");
    await syncNotes(a.db, cloud, key);
    const names = [...cloud.files.keys()].filter((k) => k.startsWith("n-"));
    // Swap the two files: each now claims to be the other note.
    const [f1, f2] = [cloud.files.get(names[0]!)!, cloud.files.get(names[1]!)!];
    cloud.files.set(names[0]!, f2);
    cloud.files.set(names[1]!, f1);
    cloud.files.set("n-garbage.json", "{}");
    const b = await phone();
    expect(await syncNotes(b.db, cloud, key)).toMatchObject({ downloaded: 0, unreadable: 3 });
    void x;
    void y;
  });
});
