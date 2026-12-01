import { describe, expect, it } from "vitest";
import { LettersStore, checkLetter, isSealed, yearsFrom } from "../src/logic/letters";
import { preparePersonal } from "../src/logic/schema";
import { memoryDb } from "./helpers";

const NOW = new Date("2026-11-30T12:00:00Z");

async function store(now = NOW) {
  const db = memoryDb();
  await preparePersonal(db);
  let n = 0;
  let clock = now;
  const letters = new LettersStore(db, () => clock, () => `l${++n}`);
  return { db, letters, setNow: (d: Date) => (clock = d) };
}

describe("private letters", () => {
  it("checks recipient, text and the opening date", () => {
    expect(checkLetter("", "", NOW, NOW).sort()).toEqual(["empty", "no_recipient", "too_soon"]);
    expect(checkLetter("Me", "Hello", new Date("2026-12-02T12:00:00Z"), NOW)).toEqual([]);
    expect(checkLetter("Me", "Hello", new Date("2127-01-01T00:00:00Z"), NOW)).toEqual(["too_far"]);
  });

  it("keeps a letter sealed until its date, then lists it first", async () => {
    const { letters, setNow } = await store();
    await letters.create("My daughter", "For your eighteenth birthday.", yearsFrom(NOW, 10));
    await letters.create("Me", "One year later.", new Date("2027-11-30T12:00:00Z"));
    let list = await letters.list();
    expect(list.map((l) => l.recipient)).toEqual(["Me", "My daughter"]);
    expect(list.every((l) => isSealed(l, NOW))).toBe(true);
    setNow(new Date("2027-12-01T00:00:00Z"));
    list = await letters.list();
    expect(isSealed(list[0]!, new Date("2027-12-01T00:00:00Z"))).toBe(false);
    expect(list[0]!.recipient).toBe("Me");
  });

  it("refuses an invalid letter and records opening early", async () => {
    const { letters } = await store();
    await expect(letters.create("Me", "Too soon", new Date("2026-11-30T13:00:00Z"))).rejects.toThrow(/too_soon/);
    const l = await letters.create("Me", "Later", yearsFrom(NOW, 1));
    await letters.openEarly(l.id);
    const [after] = await letters.list();
    expect(after!.opened_at).toBe(NOW.toISOString());
    expect(isSealed(after!, NOW)).toBe(false);
    await letters.remove(l.id);
    expect(await letters.list()).toEqual([]);
  });
});
