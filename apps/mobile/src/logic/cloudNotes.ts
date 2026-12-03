/**
 * Notes in the person's own cloud (HIP-0002 Section 6, SPECIFICATION Section 9): iCloud on Apple devices, Google
 * Drive's app data folder elsewhere. The cloud provider stores only ciphertext.
 *
 * - Every note is one file, `n-{id}.json`, encrypted with XChaCha20-Poly1305 under the notes key (32 random bytes)
 *   with the format and the note identifier as associated data. Deleted notes stay as encrypted tombstones, so a
 *   deletion reaches every device.
 * - `vault.json` holds the notes key wrapped with a key derived from the recovery code (30 Crockford base32
 *   characters, 150 random bits) by HKDF-SHA256. The recovery code is shown once and kept by the person; with it
 *   and their cloud account, a new phone gets every note back. The notes key itself stays in this device's secure
 *   storage.
 * - Syncing keeps the newer version of each note. If a note changed on two devices since they last agreed, both
 *   versions are kept: the other device's in place and this device's as a copy.
 *
 * Nothing here is a new primitive: XChaCha20-Poly1305 (@noble/ciphers) and HKDF-SHA256 (@noble/hashes).
 */
import { xchacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import { fromBase64url, toBase64url } from "@humanity/protocol";
import * as v2 from "@humanity/protocol/v2";
import type { SqlDatabase } from "@humanity/database";
import { searchText, type Note } from "./notes";

/** A folder in a cloud drive that only this app can see. */
export interface CloudFolder {
  /** File names in the folder. */
  list(): Promise<string[]>;
  read(name: string): Promise<string | null>;
  write(name: string, text: string): Promise<void>;
  remove(name: string): Promise<void>;
}

export const VAULT_FORMAT = "humanity-notes-vault-1";
export const NOTE_FILE_FORMAT = "humanity-note-1";
const RECOVERY_INFO = "humanity-notes-recovery-1";
const VAULT = "vault.json";
const enc = new TextEncoder();
const dec = new TextDecoder();

interface VaultFile {
  format: typeof VAULT_FORMAT;
  kdf: "hkdf-sha256";
  salt: string;
  nonce: string;
  wrapped_key: string;
}

interface NoteFile {
  format: typeof NOTE_FILE_FORMAT;
  nonce: string;
  ciphertext: string;
}

/** What a note file decrypts to. A tombstone has empty text and `deleted: true`. */
interface NoteRecord {
  id: string;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
  deleted: boolean;
}

export class CloudNotesError extends Error {
  constructor(
    readonly code: "no_vault" | "vault_exists" | "wrong_code" | "bad_code" | "damaged",
    message: string,
  ) {
    super(message);
    this.name = "CloudNotesError";
  }
}

/** A new recovery code: 30 characters, 150 random bits (the letter code format of HMP-2 Section 4.8). */
export const newRecoveryCode = (): string => v2.newLetterCode();
export const normalizeRecoveryCode = (input: string): string | null => v2.normalizeLetterCode(input);
export const formatRecoveryCode = (code: string): string => v2.formatLetterCode(code);

function recoveryKey(code: string, salt: Uint8Array): Uint8Array {
  return hkdf(sha256, enc.encode(code), salt, enc.encode(RECOVERY_INFO), 32);
}

const noteFileName = (id: string) => `n-${toBase64url(enc.encode(id))}.json`;
const noteAad = (id: string) => enc.encode(`${NOTE_FILE_FORMAT}\u0000${id}`);

export function sealNote(key: Uint8Array, record: NoteRecord, random: (n: number) => Uint8Array = randomBytes): string {
  const nonce = random(24);
  const ct = xchacha20poly1305(key, nonce, noteAad(record.id)).encrypt(enc.encode(JSON.stringify(record)));
  const file: NoteFile = { format: NOTE_FILE_FORMAT, nonce: toBase64url(nonce), ciphertext: toBase64url(ct) };
  return JSON.stringify(file);
}

export function openNote(key: Uint8Array, name: string, text: string): NoteRecord | null {
  try {
    const f = JSON.parse(text) as NoteFile;
    if (f.format !== NOTE_FILE_FORMAT) return null;
    const plain = JSON.parse(dec.decode(xchacha20poly1305(key, fromBase64url(f.nonce, 24), noteAadFromName(name)).decrypt(fromBase64url(f.ciphertext)))) as NoteRecord;
    // The identifier inside must match the file it came from (the associated data already binds them).
    if (noteFileName(plain.id) !== name || typeof plain.updated_at !== "string") return null;
    return plain;
  } catch {
    return null;
  }
}

function noteAadFromName(name: string): Uint8Array {
  const m = /^n-([A-Za-z0-9_-]+)\.json$/.exec(name);
  if (!m) throw new Error("not a note file");
  return noteAad(dec.decode(fromBase64url(m[1]!)));
}

/** Creates the vault for a new notes key. Refuses to replace an existing vault. */
export async function createVault(folder: CloudFolder, notesKey: Uint8Array, code: string): Promise<void> {
  if (await folder.read(VAULT)) throw new CloudNotesError("vault_exists", "This cloud already holds notes from HUMANITY; restore them with their recovery code");
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) throw new CloudNotesError("bad_code", "Not a recovery code");
  const salt = randomBytes(16);
  const nonce = randomBytes(24);
  const wrapped = xchacha20poly1305(recoveryKey(normalized, salt), nonce, enc.encode(VAULT_FORMAT)).encrypt(notesKey);
  const vault: VaultFile = { format: VAULT_FORMAT, kdf: "hkdf-sha256", salt: toBase64url(salt), nonce: toBase64url(nonce), wrapped_key: toBase64url(wrapped) };
  await folder.write(VAULT, JSON.stringify(vault));
}

export async function hasVault(folder: CloudFolder): Promise<boolean> {
  return (await folder.read(VAULT)) !== null;
}

/** Recovers the notes key from the vault with the recovery code. */
export async function openVault(folder: CloudFolder, code: string): Promise<Uint8Array> {
  const raw = await folder.read(VAULT);
  if (!raw) throw new CloudNotesError("no_vault", "No HUMANITY notes in this cloud");
  const normalized = normalizeRecoveryCode(code);
  if (!normalized) throw new CloudNotesError("bad_code", "Not a recovery code");
  let v: VaultFile;
  try {
    v = JSON.parse(raw) as VaultFile;
  } catch {
    throw new CloudNotesError("damaged", "The vault cannot be read");
  }
  if (v.format !== VAULT_FORMAT || v.kdf !== "hkdf-sha256") throw new CloudNotesError("damaged", "Unknown vault format");
  try {
    return xchacha20poly1305(recoveryKey(normalized, fromBase64url(v.salt, 16)), fromBase64url(v.nonce, 24), enc.encode(VAULT_FORMAT)).decrypt(fromBase64url(v.wrapped_key));
  } catch {
    throw new CloudNotesError("wrong_code", "This recovery code does not open these notes");
  }
}

export interface SyncReport {
  uploaded: number;
  downloaded: number;
  deleted: number;
  conflicts: number;
  unreadable: number;
}

interface LocalState {
  note: Note | null;
  tombstone: string | null;
  synced: string | null;
}

/**
 * Brings the device's notes and the cloud folder to the same state. Safe to run at any time; interrupted runs are
 * finished by the next one.
 */
export async function syncNotes(db: SqlDatabase, folder: CloudFolder, key: Uint8Array, now: () => Date = () => new Date()): Promise<SyncReport> {
  const report: SyncReport = { uploaded: 0, downloaded: 0, deleted: 0, conflicts: 0, unreadable: 0 };
  const remote = new Map<string, NoteRecord>();
  for (const name of await folder.list()) {
    if (!name.startsWith("n-")) continue;
    const text = await folder.read(name);
    const rec = text ? openNote(key, name, text) : null;
    if (rec) remote.set(rec.id, rec);
    else report.unreadable++;
  }
  const notes = await db.all<Note>("SELECT id, title, body, created_at, updated_at FROM notes");
  const tombs = await db.all<{ id: string; deleted_at: string }>("SELECT id, deleted_at FROM note_tombstones");
  const synced = await db.all<{ id: string; synced_at: string }>("SELECT id, synced_at FROM note_sync");
  const local = new Map<string, LocalState>();
  const at = (id: string) => local.get(id) ?? (local.set(id, { note: null, tombstone: null, synced: null }), local.get(id)!);
  for (const n of notes) at(n.id).note = n;
  for (const t of tombs) at(t.id).tombstone = t.deleted_at;
  for (const s of synced) at(s.id).synced = s.synced_at;

  const ids = new Set([...local.keys(), ...remote.keys()]);
  for (const id of ids) {
    const l = local.get(id) ?? { note: null, tombstone: null, synced: null };
    const r = remote.get(id) ?? null;
    const localTime = l.note?.updated_at ?? l.tombstone;
    if (!localTime && !r) continue;
    const localChanged = localTime !== null && localTime !== undefined && localTime !== l.synced;
    const remoteChanged = r !== null && r.updated_at !== l.synced;

    if (r && (!localTime || (!localChanged && remoteChanged))) {
      await applyRemote(db, r);
      r.deleted ? report.deleted++ : report.downloaded++;
      await markSynced(db, id, r.updated_at);
      continue;
    }
    if (localTime && (!r || (localChanged && !remoteChanged))) {
      await upload(folder, key, l, id);
      report.uploaded++;
      await markSynced(db, id, localTime);
      continue;
    }
    if (r && localTime && localChanged && remoteChanged) {
      if (r.updated_at === localTime && !r.deleted === !!l.note) {
        await markSynced(db, id, localTime);
        continue;
      }
      // Changed on both sides since they last agreed: keep both. A deletion never wins over an edit.
      report.conflicts++;
      if (l.note && !r.deleted) {
        await applyRemote(db, r);
        await keepCopy(db, l.note, now);
        await markSynced(db, id, r.updated_at);
      } else if (l.note && r.deleted) {
        await upload(folder, key, l, id);
        await markSynced(db, id, localTime);
      } else if (!l.note && !r.deleted) {
        await applyRemote(db, r);
        await markSynced(db, id, r.updated_at);
      } else {
        await markSynced(db, id, r.updated_at);
      }
    }
  }
  return report;
}

async function upload(folder: CloudFolder, key: Uint8Array, l: LocalState, id: string): Promise<void> {
  const rec: NoteRecord = l.note
    ? { id, title: l.note.title, body: l.note.body, created_at: l.note.created_at, updated_at: l.note.updated_at, deleted: false }
    : { id, title: "", body: "", created_at: l.tombstone!, updated_at: l.tombstone!, deleted: true };
  await folder.write(noteFileName(id), sealNote(key, rec));
}

async function applyRemote(db: SqlDatabase, r: NoteRecord): Promise<void> {
  if (r.deleted) {
    await db.run("DELETE FROM notes WHERE id = ?", [r.id]);
    await db.run("INSERT INTO note_tombstones (id, deleted_at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET deleted_at = excluded.deleted_at", [r.id, r.updated_at]);
    return;
  }
  await db.run("DELETE FROM note_tombstones WHERE id = ?", [r.id]);
  await db.run(
    "INSERT INTO notes (id, title, body, search_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET title = excluded.title, body = excluded.body, search_text = excluded.search_text, created_at = excluded.created_at, updated_at = excluded.updated_at",
    [r.id, r.title, r.body, searchText(r.title, r.body), r.created_at, r.updated_at],
  );
}

/** Saves this device's version of a conflicting note as a new note, so nothing written is lost. */
async function keepCopy(db: SqlDatabase, n: Note, now: () => Date): Promise<void> {
  const id = `${n.id}-copy-${now().getTime().toString(36)}`;
  const at = now().toISOString();
  await db.run("INSERT INTO notes (id, title, body, search_text, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)", [id, n.title, n.body, searchText(n.title, n.body), n.created_at, at]);
}

async function markSynced(db: SqlDatabase, id: string, at: string): Promise<void> {
  await db.run("INSERT INTO note_sync (id, synced_at) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET synced_at = excluded.synced_at", [id, at]);
}
