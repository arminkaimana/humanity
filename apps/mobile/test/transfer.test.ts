import { describe, expect, it } from "vitest";
import { generateKeyPair } from "@humanity/protocol";
import { HeldStore } from "../src/logic/held";
import { LettersStore, yearsFrom } from "../src/logic/letters";
import { NotesStore } from "../src/logic/notes";
import { preparePersonal } from "../src/logic/schema";
import { SettingsStore } from "../src/logic/settings";
import { TransferError, applyPersonal, collectPersonal, newTransferCode, normalizeTransferCode, openTransfer, sealTransfer } from "../src/logic/transfer";
import { NET, memory, memoryDb } from "./helpers";

const NOW = new Date("2026-11-30T12:00:00Z");

async function device() {
  const db = memoryDb();
  await preparePersonal(db);
  return { db, notes: new NotesStore(db, () => NOW), letters: new LettersStore(db, () => NOW), held: new HeldStore(db, () => NOW), settings: new SettingsStore(db) };
}

describe("device-to-device transfer", () => {
  it("makes codes of 20 base32 characters and reads them forgivingly", () => {
    const code = newTransferCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){4}$/);
    expect(newTransferCode()).not.toBe(code);
    expect(normalizeTransferCode(code.toLowerCase().replace(/-/g, " "))).toBe(code);
    expect(normalizeTransferCode("oooo-iiii-llll-0000-1111")).toBe("0000-1111-1111-0000-1111");
    expect(normalizeTransferCode("too short")).toBeNull();
    expect(normalizeTransferCode("UUUU-UUUU-UUUU-UUUU-UUUU")).toBeNull();
  });

  it("moves notes, letters, held memories, settings and the chosen key, without overwriting", async () => {
    const a = await device();
    await a.notes.create("Seeds", "Tomatoes and beans");
    await a.letters.create("Me", "In ten years", yearsFrom(NOW, 10));
    await a.held.hold(memory("Held on the old phone", "2026-11-30T11:59:00Z").signed, NET);
    await a.settings.set("locale", "ru");
    const key = generateKeyPair();

    const code = newTransferCode();
    const file = sealTransfer(await collectPersonal(a.db, key.secretKey, NOW), code);
    expect(file).not.toContain("Tomatoes");
    expect(file).not.toContain(key.secretKey);

    const b = await device();
    await b.settings.set("locale", "es");
    const data = openTransfer(file, code.toLowerCase());
    expect(data.device_key).toBe(key.secretKey);
    const summary = await applyPersonal(b.db, data);
    expect(summary).toEqual({ notes: 1, letters: 1, held: 1, settings: 0 });
    expect((await b.notes.list())[0]!.body).toBe("Tomatoes and beans");
    expect((await b.letters.list())[0]!.recipient).toBe("Me");
    expect((await b.held.list())[0]!.signed.event.body.content).toBe("Held on the old phone");
    expect(await b.settings.get("locale", "")).toBe("es");
    // A second import adds nothing.
    expect(await applyPersonal(b.db, data)).toEqual({ notes: 0, letters: 0, held: 0, settings: 0 });
  });

  it("refuses a wrong code, a changed file and other files", async () => {
    const a = await device();
    await a.notes.create("Private", "text");
    const code = newTransferCode();
    const file = sealTransfer(await collectPersonal(a.db, null, NOW), code);
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as TransferError).code;
      }
      return "no error";
    };
    expect(err(() => openTransfer(file, newTransferCode()))).toBe("wrong_code");
    const parsed = JSON.parse(file);
    const flipped = parsed.ciphertext.slice(0, 10) + (parsed.ciphertext[10] === "A" ? "B" : "A") + parsed.ciphertext.slice(11);
    expect(err(() => openTransfer(JSON.stringify({ ...parsed, ciphertext: flipped }), code))).toBe("wrong_code");
    expect(err(() => openTransfer(JSON.stringify({ ...parsed, kdf: { ...parsed.kdf, N: 2 ** 24 } }), code))).toBe("damaged");
    expect(err(() => openTransfer('{"format":"humanity-notes-1"}', code))).toBe("not_transfer");
    expect(err(() => openTransfer("not json", code))).toBe("not_transfer");
    expect(err(() => openTransfer(file, "short"))).toBe("bad_code");
  });
});
