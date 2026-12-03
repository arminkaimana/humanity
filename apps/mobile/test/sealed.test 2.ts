import { describe, expect, it } from "vitest";
import { ManualClock } from "@humanity/core";
import * as v2 from "@humanity/protocol/v2";
import { RelayClient } from "../src/logic/relay";
import { preparePersonal } from "../src/logic/schema";
import { ReceiveError, ReceivedLettersStore, SealedLettersStore, checkLetterDraft, letterDifficulty, letterLink, parseLetterReference } from "../src/logic/sealed";
import { RoundNotYetError, drandTimeLock, fetchBeacon, type Beacon } from "../src/logic/timelock";
import { applyPersonal, collectPersonal } from "../src/logic/transfer";
import { memoryDb, testRelay } from "./helpers";

/** A real quicknet beacon published by drand (round 1000000, 2023-09-27T08:29:24Z). Tests use no network. */
const BEACON: Beacon = {
  round: 1000000,
  randomness: "b22aad4794f7451896f7a371aa46106fd84d919f3f569acd5b2fddf1d1440af3",
  signature: "83ad29e4c409f9470fc2ef02f90214df49e02b441a1a241a82d622d9f608ef98fd8b11a029f1bee9d9e83b45088abe72",
};
const OPENS = new Date("2023-09-27T08:29:24Z");
const WRITTEN = new Date("2023-09-20T10:00:00Z");

const offline = (beacons: Beacon[]) =>
  drandTimeLock(async (round) => {
    const b = beacons.find((x) => x.round === round);
    if (!b) throw new RoundNotYetError(round);
    return b;
  });

async function setup() {
  const clock = new ManualClock(WRITTEN);
  const now = () => clock.now();
  const db = memoryDb();
  await preparePersonal(db);
  const r = await testRelay({ minDifficulty: 0, clock });
  const relay = new RelayClient(r.base, r.fetchFn);
  const network = (await relay.info()).network;
  const writer = v2.letterKeyPair();
  return { clock, db, relay, network, writer, sealed: new SealedLettersStore(db, now), received: new ReceivedLettersStore(db, now) };
}

describe("sealed letters in the app", () => {
  it("checks a draft against the protocol's limits", () => {
    const now = new Date("2026-12-01T12:00:00Z");
    const later = new Date("2030-01-01T00:00:00Z");
    expect(checkLetterDraft("", " ", now, now).sort()).toEqual(["empty", "no_recipient", "too_soon"]);
    expect(checkLetterDraft("Anna", "Hello", later, now)).toEqual([]);
    expect(checkLetterDraft("A".repeat(121), "x".repeat(10001), later, now).sort()).toEqual(["recipient_too_long", "too_long"]);
    expect(checkLetterDraft("Anna", "Hello", new Date("2127-01-01T00:00:00Z"), now)).toEqual(["too_far"]);
    expect(letterDifficulty({})).toBe(8);
    expect(letterDifficulty({ letter: 12, memory: 20 })).toBe(12);
  });

  it("accepts any day from tomorrow up to 100 years, such as a birthday 50 years ahead", () => {
    const now = new Date(2026, 11, 1, 23, 30);
    expect(checkLetterDraft("Anna", "Hello", new Date(2026, 11, 2), now)).toEqual([]);
    expect(checkLetterDraft("Anna", "Hello", new Date(2026, 11, 1, 23, 59), now)).toEqual(["too_soon"]);
    expect(checkLetterDraft("Anna", "Happy 50th birthday", new Date(2076, 5, 14), now)).toEqual([]);
    expect(checkLetterDraft("Anna", "Hello", new Date(2126, 11, 2), now)).toEqual(["too_far"]);
  });

  it("finds the identifier and code in a link or in text typed by hand", () => {
    const id = "ab".repeat(32);
    const code = "0123456789ABCDEFGHJKMNPQRSTVWX";
    expect(parseLetterReference(letterLink(id, code))).toEqual({ id, code });
    expect(parseLetterReference(`Letter ${id.toUpperCase()}\ncode: ${v2.formatLetterCode(code).toLowerCase()}`)).toEqual({ id, code });
    expect(parseLetterReference(`${id} 01234-56789`)).toBeNull();
    expect(parseLetterReference(code)).toBeNull();
  });

  it("seals, holds, sends and opens a letter by its code on the date", async () => {
    const { clock, relay, network, writer, sealed, received } = await setup();
    const letter = await sealed.seal({ network, recipient: "Anna", body: "Happy birthday, Anna.", language: "en", openAt: OPENS, writerKey: writer.publicKey, difficulty: 0, timeLock: offline([]) });
    expect(letter.open_at).toBe("2023-09-27T08:29:24Z");
    expect(letter.codes).toHaveLength(1);
    expect(letter.signed.event.kind).toBe("letter");
    expect(JSON.stringify(letter.signed)).not.toContain("Anna");

    // Held on the device for the withdrawal window; nothing is in the network yet.
    expect(await sealed.due()).toEqual([]);
    await expect(sealed.publish(letter.id, relay)).rejects.toThrow(/withdrawal window/);
    expect((await relay.lookup(letter.id)).state).toBe("not_found");
    clock.advance(25 * 3600_000);
    expect((await sealed.due()).map((l) => l.id)).toEqual([letter.id]);
    expect((await sealed.publish(letter.id, relay)).state).toBe("published");

    // A recipient with the link before the date: the letter is kept and waits.
    const ref = parseLetterReference(letterLink(letter.id, letter.codes[0]!))!;
    await expect(received.receive(relay, ref.id, "0".repeat(30), offline([]))).rejects.toBeInstanceOf(ReceiveError);
    const waiting = await received.receive(relay, ref.id, ref.code, offline([]));
    expect(waiting.content).toBeNull();
    expect(await received.openDue(offline([BEACON]))).toBe(0);

    // On the date, once drand has published the round, it opens by itself.
    clock.set(new Date("2023-09-27T09:00:00Z"));
    expect(await received.openDue(offline([BEACON]))).toBe(1);
    const [opened] = await received.list();
    expect(opened!.content).toMatchObject({ to: "Anna", body: "Happy birthday, Anna.", from: null, language: "en" });

    // The writer's own key slot opens it as well (a new phone with the letter key).
    expect((await v2.openLetter(letter.signed.event.body, network, { secretKey: writer.secretKey }, letter.time_key)).body).toBe("Happy birthday, Anna.");
  });

  it("withdraws a held letter completely and retracts a sent one", async () => {
    const { clock, relay, network, writer, sealed } = await setup();
    const a = await sealed.seal({ network, recipient: "Me", body: "First.", language: "en", openAt: OPENS, writerKey: writer.publicKey, difficulty: 0, timeLock: offline([]) });
    await sealed.withdraw(a.id);
    expect(await sealed.list()).toEqual([]);

    const b = await sealed.seal({ network, recipient: "Me", body: "Second.", language: "en", openAt: OPENS, writerKey: writer.publicKey, difficulty: 0, timeLock: offline([]) });
    expect((await sealed.publish(b.id, relay, { early: true })).state).toBe("published");
    await expect(sealed.withdraw(b.id)).rejects.toThrow(/retract/);
    clock.advance(60_000);
    expect((await sealed.retract(b.id, relay, 0)).ok).toBe(true);
    expect((await sealed.get(b.id))!.state).toBe("retracted");
    expect((await relay.lookup(b.id)).state).toBe("withheld");
  });

  it("moves sealed and received letters and the letter key to another device", async () => {
    const { relay, network, writer, sealed, received } = await setup();
    const l = await sealed.seal({ network, recipient: "Me", body: "Kept.", language: "en", openAt: OPENS, writerKey: writer.publicKey, difficulty: 0, timeLock: offline([]) });
    await sealed.publish(l.id, relay, { early: true });
    await received.receive(relay, l.id, l.codes[0]!, offline([]));
    const data = JSON.parse(JSON.stringify(await collectPersonal((sealed as any).db, null, WRITTEN, writer.secretKey)));
    expect(data.letter_key).toBe(writer.secretKey);
    const other = memoryDb();
    await preparePersonal(other);
    expect((await applyPersonal(other, data)).letters).toBe(2);
    expect(await new SealedLettersStore(other).list()).toEqual(await sealed.list());
    expect(await new ReceivedLettersStore(other).list()).toEqual(await received.list());
    expect((await applyPersonal(other, data)).letters).toBe(0);
  });

  it("refuses a code that opens no slot and an event that is not a letter", async () => {
    const { relay, network, writer, sealed, received } = await setup();
    const l = await sealed.seal({ network, recipient: "Me", body: "Text.", language: "en", openAt: OPENS, writerKey: writer.publicKey, difficulty: 0, timeLock: offline([]) });
    await sealed.publish(l.id, relay, { early: true });
    await expect(received.receive(relay, l.id, v2.newLetterCode(), offline([]))).rejects.toMatchObject({ problem: "wrong_code" });
    await expect(received.receive(relay, "0".repeat(64), l.codes[0]!, offline([]))).rejects.toMatchObject({ problem: "not_found" });
    expect(await received.list()).toEqual([]);
  });
});

describe("drand beacons", () => {
  it("does not ask the network for a round that is still in the future", async () => {
    let asked = 0;
    const fetchFn = async () => (asked++, new Response("{}"));
    await expect(fetchBeacon(BEACON.round, fetchFn, () => new Date("2023-09-27T08:29:00Z"))).rejects.toBeInstanceOf(RoundNotYetError);
    expect(asked).toBe(0);
  });

  it("tries the next endpoint when one fails, and the beacon is verified before use", async () => {
    const seen: string[] = [];
    const fetchFn = async (url: string) => {
      seen.push(new URL(url).host);
      if (seen.length === 1) throw new Error("offline");
      return new Response(JSON.stringify(BEACON));
    };
    expect(await fetchBeacon(BEACON.round, fetchFn, () => new Date("2024-01-01T00:00:00Z"))).toEqual(BEACON);
    expect(seen).toEqual(["api.drand.sh", "api2.drand.sh"]);

    // A forged beacon is refused by tlock-js, so a letter cannot be opened with it.
    const lock = offline([BEACON]);
    const ct = await lock.lock(BEACON.round, new Uint8Array(32).fill(7));
    expect(await lock.unlock(BEACON.round, ct)).toEqual(new Uint8Array(32).fill(7));
    const forged = offline([{ ...BEACON, signature: BEACON.signature.replace(/^83/, "84") }]);
    await expect(forged.unlock(BEACON.round, ct)).rejects.toThrow();
  });
});
