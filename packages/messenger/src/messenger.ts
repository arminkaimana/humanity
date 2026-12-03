/**
 * A messenger over HMP (HIP-0003). MLS (RFC 9420, ts-mls) does the cryptography; HMP carries it:
 *
 * - The person's messaging key (Ed25519) signs `key_package` events. Each KeyPackage's basic credential is that key
 *   followed by a 16-byte device identifier: a person with a phone and a tablet is two MLS members with one key.
 *   Others see one person; the devices share nothing but the messaging key (HIP-0003 Section 5.1).
 * - Every MLS message travels as an `mls_message` signed with a fresh key, in a mailbox that names no one:
 *   Welcomes go to HEX(domain_hash("HMP:MAILBOX:2", KeyPackageRef)), and everything in an epoch to
 *   HEX(MLS-Exporter("HMP mailbox 2", "", 32)) of that epoch.
 * - One device commits: the one at the lowest leaf of the tree whose person has not announced leaving and which
 *   no device of its own person has retired. At first that is the creator; if the creator leaves, the next takes over. Everyone computes the same answer from the same
 *   state, so concurrent commits, which MLS would have to resolve, do not happen. Others send only application
 *   messages; leaving is an application message ("leave") after which the committer removes the member.
 *
 * The same class runs in the app and in bots; the platform supplies a store and a relay.
 */
import { fromBase64url, fromHex, generateKeyPair, isCompositeSecretKey as isCompositeSecret, toBase64url, toHex, utf8, fromUtf8, v2, type KeyPair } from "@humanity/protocol";
import { sha256 } from "@noble/hashes/sha2.js";
import { randomBytes } from "@noble/hashes/utils.js";
import {
  clientStateDecoder,
  clientStateEncoder,
  createApplicationMessage,
  createCommit,
  createGroup,
  decode,
  defaultProposalTypes,
  defaultCredentialTypes,
  encode,
  generateKeyPackage,
  getCredentialFromLeafIndex,
  getGroupMembers,
  joinGroup,
  keyPackageDecoder,
  keyPackageEncoder,
  makeKeyPackageRef,
  mlsExporter,
  mlsMessageDecoder,
  mlsMessageEncoder,
  nodeTypes,
  privateKeyPackageDecoder,
  privateKeyPackageEncoder,
  processKeyPackage,
  processMessage,
  wireformats,
  zeroOutUint8Array,
  type AuthenticationService,
  type ClientState,
  type CiphersuiteImpl,
  type KeyPackage,
  type MlsContext,
  type PrivateKeyPackage,
} from "ts-mls";
import { MLS_CIPHER_SUITE, mlsSuite } from "./crypto.js";
import { contactLink, type ContactCard } from "./card.js";
import type { MessagingRelay } from "./relay.js";
import type { MessengerStore } from "./store.js";

export type Role = "person" | "bot";

export interface ChatMessage {
  /** The HMP event identifier, or a local identifier for messages not sent yet. */
  id: string;
  /** Messaging key of the sender. */
  from: string;
  mine: boolean;
  text: string;
  /** The time the sender claims (event created_at). `mine` is true for messages from any of this person's devices. */
  at: string;
  /** "text" for messages; the others are changes of membership shown in the conversation. */
  kind: "text" | "joined" | "left" | "removed";
  /** For membership changes: the member concerned. */
  about?: string;
  /** A photo or file sent with the message (`text` is then its caption, possibly empty). */
  file?: FileInfo;
}

/** A file in a chat. Its bytes arrive in parts and are read with `fileData` once `ready`. */
export interface FileInfo {
  id: string;
  name: string;
  mime: string;
  size: number;
  width?: number;
  height?: number;
  /** All parts arrived and the content matches its hash. */
  ready: boolean;
}

/** What `sendFile` takes. */
export interface OutgoingFile {
  name: string;
  mime: string;
  bytes: Uint8Array;
  caption?: string;
  width?: number;
  height?: number;
}

export interface Chat {
  /** MLS group identifier, hex. */
  id: string;
  title: string | null;
  /** Messaging keys of the other members. */
  members: string[];
  /** True when this device is the chat's committer and may add and remove members. */
  owner: boolean;
  /** Set when this device left or was removed: the chat stays readable here, but nothing more is sent or received. */
  ended: null | "left" | "removed";
  /** True while this device waits to be added (after a restore from backup): the history is readable, nothing new yet. */
  waiting: boolean;
  last: ChatMessage | null;
}

export interface MessengerOptions {
  role?: Role;
  now?: () => Date;
  /** How long published key packages stay valid; at most 90 days. */
  keyPackageDays?: number;
  /** How long messages stay on Relays; at most 30 days. */
  messageDays?: number;
  /** The messaging key's secret to use when the store has none yet, for example one kept in the person's synced keychain. */
  identitySecret?: string;
  /**
   * An identifier of this installation that is never backed up. When the store was restored from a backup or moved
   * from another phone, the identifiers differ, and this copy becomes a new device instead of sharing the old one's
   * MLS members, which may still be in use.
   */
  installation?: string;
  /** How often the committer looks for members' new and abandoned devices. */
  deviceCheckHours?: number;
}

/** A device of this person, from the key packages it publishes. */
export interface Device {
  id: string;
  current: boolean;
  /** When it last published a key package. */
  seen: string;
}

/** Application content inside MLS. Never visible outside the MLS ciphertext. */
type FileHeader = { v: 1; type: "file"; id: string; name: string; mime: string; size: number; parts: number; sha256: string; caption: string; width?: number; height?: number };
type Payload = { v: 1; type: "text"; text: string } | { v: 1; type: "title"; title: string } | { v: 1; type: "leave" } | { v: 1; type: "retire"; device: string } | FileHeader;

/**
 * Files travel inside MLS like messages, so Relays see only more `mls_message` events of the usual size: a JSON header
 * (name, type, size, SHA-256), then the bytes in binary parts, each in its own application message:
 *   0xF1 || file id (16 bytes) || part index (uint16, big endian) || up to PART_BYTES bytes
 * JSON payloads start with "{", so the first byte tells them apart.
 */
const PART_MAGIC = 0xf1;
const PART_BYTES = 10_000;
/** At most 32 parts: a photo the app has made smaller, a voice note, a short document. */
export const MAX_FILE_BYTES = 32 * PART_BYTES;

interface StoredKeyPackage {
  ref: string;
  public: string;
  private: string;
  expires_at: string;
  mailbox: string;
  /** When a Welcome used it. Used key packages are replaced at once and their private keys deleted after a grace period. */
  used_at?: string;
}

interface StoredGroup {
  id: string;
  /** Encoded MLS state; empty once the chat ended on this device (the secrets are not kept). */
  state: string;
  title: string | null;
  /** Members who announced that they leave and are not removed yet. */
  left: string[];
  /** Devices ("key/device") that a device of the same person retired and that are not removed yet. */
  retired: string[];
  /** Waiting to be added again after a restore; the state is empty. */
  waiting: boolean;
  /** A device of this person that this copy replaces, to retire in this chat (set after a restore). */
  replaces: string | null;
  /** When the committer last looked for new and abandoned devices. */
  checked: string;
  ended: null | "left" | "removed";
  /** Other members when the chat ended, for showing it afterwards. */
  members: string[];
  /** Mailboxes of this and earlier epochs, kept while their messages may still be on Relays. */
  mailboxes: { box: string; until: string }[];
  cursor: string;
  seen: string[];
}

const MAILBOX_LABEL = "HMP mailbox 2";
const DAY = 86_400_000;
/** How long a used key package can still accept a Welcome, for someone who fetched it at the same moment. */
const USED_GRACE_MS = 2 * DAY;
function concatAll(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const MAX_TEXT = 4000;

const DEVICE_BYTES = 16;

/**
 * A credential's identity: the key_id of the person's messaging key (32 bytes), then the device (absent in
 * credentials from before devices). `key` is that key_id in hex: the person's identifier in chats (HMP-2 Section 4.9).
 */
function parseIdentity(identity: Uint8Array | undefined): { key: string; device: string | null } | null {
  if (!identity || (identity.length !== 32 && identity.length !== 32 + DEVICE_BYTES)) return null;
  return { key: toHex(identity.subarray(0, 32)), device: identity.length === 32 ? null : toBase64url(identity.subarray(32)) };
}

/** Accepts basic credentials whose identity is the key_id of a messaging key, optionally followed by a device. The key packages that carry them are signed by that key. */
const authService: AuthenticationService = {
  batchSize: 64,
  async validateCredentialBatch(batches) {
    for (const batch of batches)
      for (const item of batch) {
        const c = item.credential as { credentialType: number; identity?: Uint8Array };
        if (c.credentialType !== defaultCredentialTypes.basic || !parseIdentity(c.identity)) {
          return { kind: "error", error: "credential is not an HMP messaging key" };
        }
      }
    return { kind: "ok" };
  },
};

export class MessengerError extends Error {
  constructor(
    readonly code: "no_key_package" | "relay" | "not_owner" | "too_long" | "unknown_chat" | "ended" | "not_member" | "waiting" | "file_too_large",
    message: string,
  ) {
    super(message);
    this.name = "MessengerError";
  }
}

export class Messenger {
  private constructor(
    private readonly store: MessengerStore,
    readonly relay: MessagingRelay,
    readonly identity: KeyPair,
    /** This device, base64url of 16 random bytes. */
    readonly device: string,
    private readonly cs: CiphersuiteImpl,
    private readonly opts: Required<Omit<MessengerOptions, "identitySecret" | "installation">>,
  ) {}

  /**
   * Opens the messenger kept in `store`, creating a messaging key the first time (or taking `identitySecret`), and
   * a device identifier. A store restored onto another installation becomes a new device of the same person.
   */
  static async open(store: MessengerStore, relay: MessagingRelay, options: MessengerOptions = {}): Promise<Messenger> {
    let secret = await store.get("identity");
    // Messaging keys are composite ML-DSA-65 + Ed25519 keys (HIP-0004). An Ed25519-only key from before is replaced.
    if (secret && !isCompositeSecret(secret)) {
      for (const [k] of await store.list("kp:")) await store.delete(k);
      secret = null;
    }
    if (!secret) {
      secret = options.identitySecret && isCompositeSecret(options.identitySecret) ? options.identitySecret : generateKeyPair().secretKey;
      await store.set("identity", secret);
    }
    const { identitySecret: _s, installation, ...rest } = options;
    const opts = { role: "person" as Role, now: () => new Date(), keyPackageDays: 60, messageDays: 30, deviceCheckHours: 12, ...rest };
    if (opts.keyPackageDays > v2.MESSAGING_LIMITS.maxKeyPackageDays || opts.messageDays > v2.MESSAGING_LIMITS.maxMessageDays) throw new RangeError("expiry beyond HMP limits");
    let device = await store.get("device");
    const stored = await store.get("installation");
    if (device && installation && stored && stored !== installation) await becomeNewDevice(store, device);
    if (!device || (installation && stored && stored !== installation)) {
      device = toBase64url(randomBytes(DEVICE_BYTES));
      await store.set("device", device);
    }
    if (installation) await store.set("installation", installation);
    return new Messenger(store, relay, v2.keyPairFromSecret(secret), device, await mlsSuite(), opts);
  }

  /**
   * Takes a messaging key moved from the person's other phone (a transfer file), so that this device is the same
   * person in chats. Only while this device has no chats: their MLS members carry the key it has now.
   */
  static async adoptIdentity(store: MessengerStore, secret: string): Promise<boolean> {
    if (!isCompositeSecret(secret)) return false;
    const key = v2.keyPairFromSecret(secret);
    const current = await store.get("identity");
    if (current && v2.keyPairFromSecret(current).publicKey === key.publicKey) return true;
    if ((await store.list("group:")).length > 0) return false;
    await store.set("identity", secret);
    for (const [k] of await store.list("kp:")) await store.delete(k);
    await store.delete("cursor:welcome");
    return true;
  }

  private credential() {
    const identity = new Uint8Array(32 + DEVICE_BYTES);
    identity.set(fromHex(this.me, 32));
    identity.set(fromBase64url(this.device, DEVICE_BYTES), 32);
    return { credentialType: defaultCredentialTypes.basic, identity };
  }

  private get context(): MlsContext {
    return { cipherSuite: this.cs, authService };
  }

  /** This person's identifier in chats: the key_id of the messaging key (64 hex characters). */
  get me(): string {
    return this.identity.keyId;
  }

  /** The card others scan or open to start a conversation with this messenger. */
  card(): ContactCard {
    return { key: this.me, relays: [this.relay.baseUrl] };
  }

  link(): string {
    return contactLink(this.card());
  }

  // -------------------------------------------------------------------------------------------------------------
  // Publishing: key packages and messages as HMP events

  private async network(): Promise<string> {
    return (await this.relay.info()).network;
  }

  private async difficulty(kind: v2.EventKind): Promise<number> {
    const d = (await this.relay.info()).min_difficulty[kind] ?? 8;
    return Math.min(Math.max(Math.floor(d), 0), 24);
  }

  private async publish(kind: "key_package" | "mls_message", body: object, key: KeyPair): Promise<string> {
    const { id, signed } = v2.createEvent({ network: await this.network(), kind, body, difficulty: await this.difficulty(kind), createdAt: stamp(this.opts.now()) }, key.secretKey, key.publicKey);
    if (kind === "mls_message") await this.store.set(`sent:${id}`, "1");
    const r = await this.relay.submit(signed as v2.SignedEvent);
    if (!r.ok) throw new MessengerError("relay", `${r.code}: ${r.message}`);
    return id;
  }

  /**
   * Sends one MLS message to a mailbox, each event signed with a fresh key (HMP-2 Section 4.10). A message longer than
   * the payload limit goes in parts; the returned identifier is then "parts:" and the message's SHA-256, the same
   * identifier readers give the reassembled message.
   */
  private async send(mailbox: string, mlsMessage: Uint8Array): Promise<string> {
    const expires = stamp(new Date(this.opts.now().getTime() + this.opts.messageDays * DAY));
    const max = v2.MESSAGING_LIMITS.maxPayloadBytes;
    if (mlsMessage.length <= max) {
      const body: v2.MlsMessageBody = { scheme: v2.MLS_SCHEME, mailbox, payload: toBase64url(mlsMessage), part: null, expires_at: expires };
      return this.publish("mls_message", body, v2.generateEd25519KeyPair());
    }
    const count = Math.ceil(mlsMessage.length / max);
    if (count > v2.MESSAGING_LIMITS.maxParts) throw new MessengerError("file_too_large", "This MLS message is too large for the relay");
    const of = toHex(sha256(mlsMessage));
    const id = `parts:${of}`;
    await this.store.set(`sent:${id}`, "1");
    for (let index = 0; index < count; index++) {
      const body: v2.MlsMessageBody = { scheme: v2.MLS_SCHEME, mailbox, payload: toBase64url(mlsMessage.subarray(index * max, (index + 1) * max)), part: { of, index, count }, expires_at: expires };
      await this.publish("mls_message", body, v2.generateEd25519KeyPair());
    }
    return id;
  }

  /**
   * Turns the parts of long MLS messages into whole messages (HMP-2 Section 4.10). Parts are kept until every index
   * has one; several candidates per index are kept, because anyone who knows a mailbox can add false parts, and a
   * bounded number of combinations is tried against the SHA-256 in `of`. Whole messages pass through unchanged.
   */
  private async joinParts(events: { id: string; event: v2.Event<v2.MlsMessageBody> }[]): Promise<{ id: string; event: v2.Event<v2.MlsMessageBody> }[]> {
    const out: { id: string; event: v2.Event<v2.MlsMessageBody> }[] = [];
    for (const e of events) {
      const part = e.event.body.part;
      if (!part) {
        out.push(e);
        continue;
      }
      const { of, index, count } = part;
      if (await this.store.get(`mdone:${of}`)) continue;
      const key = `mpart:${of}:${String(index).padStart(2, "0")}:`;
      const candidates = await this.store.list(key);
      if (candidates.length >= 4 || candidates.some(([k]) => k.endsWith(e.id))) continue;
      await this.store.set(key + e.id, JSON.stringify({ payload: e.event.body.payload, count, created_at: e.event.created_at }));
      const all = await this.store.list(`mpart:${of}:`);
      const byIndex: { payload: string; created_at: string }[][] = Array.from({ length: count }, () => []);
      for (const [k, v] of all) {
        const p = JSON.parse(v) as { payload: string; count: number; created_at: string };
        const i = Number(k.slice(`mpart:${of}:`.length, `mpart:${of}:`.length + 2));
        if (p.count === count && i < count) byIndex[i]!.push(p);
      }
      if (byIndex.some((c) => c.length === 0)) continue;
      // Try combinations, first candidates first, at most 64 of them.
      let found: { bytes: Uint8Array; created: string } | null = null;
      const choice = new Array<number>(count).fill(0);
      for (let tries = 0; tries < 64 && !found; tries++) {
        const chosen = choice.map((c, i) => byIndex[i]![c]!);
        const bytes = concatAll(chosen.map((c) => fromBase64url(c.payload)));
        if (toHex(sha256(bytes)) === of) found = { bytes, created: chosen.map((c) => c.created_at).sort().at(-1)! };
        let i = 0;
        while (i < count && ++choice[i]! >= byIndex[i]!.length) choice[i++] = 0;
        if (i === count) break;
      }
      if (!found) continue;
      await this.store.set(`mdone:${of}`, "1");
      for (const [k] of all) await this.store.delete(k);
      out.push({ id: `parts:${of}`, event: { ...e.event, created_at: found.created, body: { ...e.event.body, payload: toBase64url(found.bytes), part: null } } });
    }
    return out;
  }

  /**
   * Keeps enough fresh key packages published so that others can start conversations. Returns how many were
   * published now. Key packages are reused until they expire.
   */
  async publishKeyPackages(target = 2): Promise<number> {
    const now = this.opts.now();
    const soon = new Date(now.getTime() + 7 * DAY);
    const all = await this.keyPackages();
    // Expired ones, and used ones after the grace period: deleting the private key means a Welcome captured now
    // cannot be opened later (RFC 9420 Section 16.8, key packages are meant to be used once).
    for (const k of all)
      if (Date.parse(k.expires_at) <= now.getTime() || (k.used_at && Date.parse(k.used_at) + USED_GRACE_MS <= now.getTime())) await this.store.delete(`kp:${k.ref}`);
    const fresh = all.filter((k) => !k.used_at && Date.parse(k.expires_at) > soon.getTime());
    let published = 0;
    for (let i = fresh.length; i < target; i++) {
      const kp = await generateKeyPackage({ credential: this.credential(), cipherSuite: this.cs });
      const ref = toHex(await makeKeyPackageRef(kp.publicPackage, this.cs.hash));
      const expires = stamp(new Date(now.getTime() + this.opts.keyPackageDays * DAY));
      const pub = encode(keyPackageEncoder, kp.publicPackage);
      const stored: StoredKeyPackage = { ref, public: toBase64url(pub), private: toBase64url(encode(privateKeyPackageEncoder, kp.privatePackage)), expires_at: expires, mailbox: v2.welcomeMailbox(fromHexBytes(ref)) };
      await this.store.set(`kp:${ref}`, JSON.stringify(stored));
      const body: v2.KeyPackageBody = { scheme: v2.MLS_SCHEME, cipher_suite: MLS_CIPHER_SUITE, key_package: toBase64url(pub), role: this.opts.role, relays: [this.relay.baseUrl], expires_at: expires };
      await this.publish("key_package", body, this.identity);
      published++;
    }
    return published;
  }

  private async keyPackages(): Promise<StoredKeyPackage[]> {
    return (await this.store.list("kp:")).map(([, v]) => JSON.parse(v) as StoredKeyPackage);
  }

  /** The newest valid key package a messaging key published on this relay, checked as HIP-0003 requires. */
  async fetchKeyPackage(key: string): Promise<{ keyPackage: KeyPackage; role: Role } | null> {
    const best = (await this.fetchKeyPackages(key))[0];
    return best ? { keyPackage: best.keyPackage, role: best.role } : null;
  }

  /** The newest valid key package of each device of a messaging key, newest first. */
  async fetchKeyPackages(key: string): Promise<{ keyPackage: KeyPackage; role: Role; device: string | null; created: string }[]> {
    const network = await this.network();
    const now = this.opts.now();
    const found: { kp: KeyPackage; role: Role; created: string; device: string | null }[] = [];
    let after: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this.relay.list({ kind: "key_package", authorId: key, after, limit: 200 });
      for (const value of res.events) {
        const r = v2.verifySignedEvent<v2.KeyPackageBody>(value, network);
        if (!r.ok || r.event.kind !== "key_package" || v2.keyIdOf(r.event.author) !== key) continue;
        const b = r.event.body;
        if (b.cipher_suite !== MLS_CIPHER_SUITE || v2.isExpired(b, now)) continue;
        const kp = decode(keyPackageDecoder, fromBase64url(b.key_package));
        const id = parseIdentity((kp?.leafNode.credential as { identity?: Uint8Array } | undefined)?.identity);
        // The credential must name the key that signed the event.
        if (!kp || !id || id.key !== key) continue;
        found.push({ kp, role: b.role, created: r.event.created_at, device: id.device });
      }
      if (!res.more) break;
      after = res.next;
    }
    found.sort((a, b) => (a.created < b.created ? 1 : -1));
    if (found[0]) await this.store.set(`role:${key}`, found[0].role);
    const seen = new Set<string>();
    const out: { keyPackage: KeyPackage; role: Role; device: string | null; created: string }[] = [];
    for (const f of found) {
      const d = f.device ?? "";
      if (seen.has(d)) continue;
      seen.add(d);
      out.push({ keyPackage: f.kp, role: f.role, device: f.device, created: f.created });
    }
    return out;
  }

  /** This person's devices, as their key packages on the relay show them, and this one. */
  async devices(): Promise<Device[]> {
    const list = await this.fetchKeyPackages(this.me);
    const out: Device[] = list.filter((k) => k.device).map((k) => ({ id: k.device!, current: k.device === this.device, seen: k.created }));
    if (!out.some((d) => d.current)) out.unshift({ id: this.device, current: true, seen: stamp(this.opts.now()) });
    return out.sort((a, b) => (a.current ? -1 : b.current ? 1 : a.seen < b.seen ? 1 : -1));
  }

  /**
   * Retires another device of this person, for example a lost phone: every chat removes it. Its key packages stay on
   * relays until they expire, so a device that keeps running is added back by the committer's next check.
   */
  async retireDevice(device: string): Promise<number> {
    if (device === this.device) throw new MessengerError("not_member", "This device cannot retire itself");
    let n = 0;
    for (const [, raw] of await this.store.list("group:")) {
      const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
      if (g.ended || g.waiting) continue;
      const { state } = await this.loadGroup(g.id);
      if (!leaves(state).some((l) => l.key === this.me && l.device === device)) continue;
      await this.sendPayload(g.id, { v: 1, type: "retire", device });
      n++;
    }
    return n;
  }

  /** Saves a contact under a name chosen on this device. Names never leave the device. */
  async saveContact(card: ContactCard, name: string): Promise<void> {
    const n = name.normalize("NFC").trim().replace(/\s+/g, " ").slice(0, 64);
    await this.store.set(`contact:${card.key}`, JSON.stringify({ key: card.key, relays: card.relays, name: n }));
  }

  async contacts(): Promise<{ key: string; relays: string[]; name: string }[]> {
    return (await this.store.list("contact:")).map(([, v]) => JSON.parse(v) as { key: string; relays: string[]; name: string }).sort((a, b) => a.name.localeCompare(b.name));
  }

  async contactName(key: string): Promise<string | null> {
    const raw = await this.store.get(`contact:${key}`);
    return raw ? (JSON.parse(raw) as { name: string }).name : null;
  }

  async removeContact(key: string): Promise<void> {
    await this.store.delete(`contact:${key}`);
  }

  /** The role a member's key packages claimed, if known. */
  async roleOf(key: string): Promise<Role | null> {
    return ((await this.store.get(`role:${key}`)) as Role | null) ?? null;
  }

  // -------------------------------------------------------------------------------------------------------------
  // Conversations

  private async loadGroup(id: string): Promise<{ g: StoredGroup; state: ClientState }> {
    const raw = await this.store.get(`group:${id}`);
    if (!raw) throw new MessengerError("unknown_chat", "No such chat on this device");
    const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
    if (g.ended) throw new MessengerError("ended", g.ended === "left" ? "You left this chat" : "You were removed from this chat");
    if (g.waiting) throw new MessengerError("waiting", "This device waits to be added to this chat");
    const state = decode(clientStateDecoder, fromBase64url(g.state));
    if (!state) throw new Error("stored chat state cannot be read");
    return { g, state };
  }

  private async epochMailbox(state: ClientState): Promise<string> {
    return toHex(await mlsExporter(state.keySchedule.exporterSecret, MAILBOX_LABEL, new Uint8Array(), 32, this.cs));
  }

  /** Saves the state and makes sure the current epoch's mailbox is read. */
  private async saveGroup(g: StoredGroup, state: ClientState): Promise<void> {
    const box = await this.epochMailbox(state);
    const now = this.opts.now();
    const until = stamp(new Date(now.getTime() + this.opts.messageDays * DAY + DAY));
    g.mailboxes = g.mailboxes.filter((m) => Date.parse(m.until) > now.getTime() && m.box !== box);
    g.mailboxes.push({ box, until });
    g.seen = g.seen.slice(-2000);
    g.state = toBase64url(encode(clientStateEncoder, state));
    await this.store.set(`group:${g.id}`, JSON.stringify(g));
  }

  /** Starts a conversation with the people or bots behind these messaging keys. */
  async createChat(keys: string[], title: string | null = null): Promise<string> {
    const own = await generateKeyPackage({ credential: this.credential(), cipherSuite: this.cs });
    const groupId = randomBytes(16);
    const state = await createGroup({ context: this.context, groupId, keyPackage: own.publicPackage, privateKeyPackage: own.privatePackage });
    const g = newGroup(toHex(groupId), title, this.opts.now());
    await this.saveGroup(g, state);
    // This person's other devices join too.
    await this.addMembers(g.id, [...new Set([...keys, this.me])]);
    if (title) await this.sendPayload(g.id, { v: 1, type: "title", title });
    return g.id;
  }

  private isCommitter(g: StoredGroup, state: ClientState): boolean {
    return committerLeaf(state, g) === state.privatePath.leafIndex;
  }

  /**
   * Adds people with all their devices, and devices of members that are not in the chat yet. Only the chat's
   * committer can (see the top of this file).
   */
  async addMembers(chatId: string, keys: string[]): Promise<void> {
    const { g, state } = await this.loadGroup(chatId);
    if (!this.isCommitter(g, state)) throw new MessengerError("not_owner", "Only the chat's committer adds people to it");
    const present = leaves(state);
    const add: KeyPackage[] = [];
    for (const key of keys) {
      const all = await this.fetchKeyPackages(key);
      // Devices already in the chat are skipped; members from before devices existed are left as they are.
      const missing = present.some((l) => l.key === key && l.device === null) ? [] : all.filter((k) => k.device !== null && !present.some((l) => l.key === key && l.device === k.device));
      if (all.length === 0 && key !== this.me && !present.some((l) => l.key === key)) throw new MessengerError("no_key_package", `No key package found for ${key}`);
      if (all.length > 0 && missing.length === 0 && !present.some((l) => l.key === key)) add.push(all[0]!.keyPackage);
      for (const k of missing) add.push(k.keyPackage);
    }
    if (add.length) await this.commitChanges(g, state, add, []);
  }

  /** One commit that adds key packages and removes leaves; announced in the old epoch, Welcomes to each new device. */
  private async commitChanges(g: StoredGroup, state: ClientState, add: KeyPackage[], remove: number[]): Promise<ClientState> {
    const proposals = [];
    const refs: string[] = [];
    for (const index of remove) proposals.push({ proposalType: defaultProposalTypes.remove, remove: { removed: index } });
    for (const keyPackage of add) {
      proposals.push(await processKeyPackage({ context: this.context, state, keyPackage }));
      refs.push(toHex(await makeKeyPackageRef(keyPackage, this.cs.hash)));
    }
    const oldBox = await this.epochMailbox(state);
    const result = await createCommit({ context: this.context, state, extraProposals: proposals, ratchetTreeExtension: true });
    result.consumed.forEach(zeroOutUint8Array);
    // Existing members learn of the change in the old epoch's mailbox; each new device finds the Welcome in its own.
    if (getGroupMembers(state).length > 1) g.seen.push(await this.send(oldBox, encode(mlsMessageEncoder, result.commit)));
    if (result.welcome && refs.length) {
      const welcome = encode(mlsMessageEncoder, result.welcome);
      for (const ref of refs) await this.send(v2.welcomeMailbox(fromHexBytes(ref)), welcome);
    }
    const removed = new Set(remove.map((i) => leaves(state).find((l) => l.index === i)).filter((l) => l?.device).map((l) => `${l!.key}/${l!.device}`));
    g.retired = g.retired.filter((r) => !removed.has(r));
    await this.noteChanges(g, state, result.newState, null);
    await this.saveGroup(g, result.newState);
    return result.newState;
  }

  /** Removes members with all their devices. Only the chat's committer can. Removed members can no longer read anything sent afterwards. */
  async removeMembers(chatId: string, keys: string[]): Promise<void> {
    const { g, state } = await this.loadGroup(chatId);
    if (!this.isCommitter(g, state)) throw new MessengerError("not_owner", "Only the chat's committer removes people from it");
    const present = leaves(state);
    for (const k of keys) if (k === this.me || !present.some((l) => l.key === k)) throw new MessengerError("not_member", "Not a member that can be removed");
    await this.commitRemovals(g, state, keys);
  }

  private async commitRemovals(g: StoredGroup, state: ClientState, keys: string[]): Promise<ClientState> {
    const targets = leaves(state).filter((l) => keys.includes(l.key) && l.key !== this.me);
    if (targets.length === 0) return state;
    return this.commitChanges(g, state, [], targets.map((l) => l.index));
  }

  /**
   * The committer's upkeep: removes devices that were retired or that stopped publishing key packages while their
   * person kept using another device, and adds members' devices that are not in the chat yet.
   */
  private async upkeep(g: StoredGroup, state: ClientState, force: boolean): Promise<ClientState> {
    const now = this.opts.now();
    const due = !g.checked || Date.parse(g.checked) + this.opts.deviceCheckHours * 3_600_000 <= now.getTime();
    const own = state.privatePath.leafIndex;
    const present = leaves(state);
    const remove = new Set(present.filter((l) => l.index !== own && l.device && g.retired.includes(`${l.key}/${l.device}`)).map((l) => l.index));
    const add: KeyPackage[] = [];
    if (due || force) {
      g.checked = stamp(now);
      for (const key of new Set(present.map((l) => l.key))) {
        if (g.left.includes(key) || present.some((l) => l.key === key && l.device === null)) continue;
        const all = await this.fetchKeyPackages(key).catch(() => null);
        if (!all || all.length === 0) continue;
        for (const l of present) if (l.key === key && l.index !== own && l.device && !all.some((k) => k.device === l.device)) remove.add(l.index);
        for (const k of all) if (k.device && !g.retired.includes(`${key}/${k.device}`) && !present.some((l) => l.key === key && l.device === k.device)) add.push(k.keyPackage);
      }
    }
    if (add.length === 0 && remove.size === 0) {
      await this.saveGroup(g, state);
      return state;
    }
    return this.commitChanges(g, state, add, [...remove]);
  }

  /**
   * Leaves a chat: tells the others, then forgets the chat's secrets on this device. The history stays readable here.
   * The committer removes this member from the group when it reads the message.
   */
  async leave(chatId: string): Promise<void> {
    const { state } = await this.loadGroup(chatId);
    const others = leaves(state).filter((l) => l.key !== this.me);
    // Sent also when only this person's other devices remain: they leave with it.
    if (leaves(state).length > 1) await this.sendPayload(chatId, { v: 1, type: "leave" });
    const after = (await this.store.get(`group:${chatId}`))!;
    const g2 = normalizeGroup(JSON.parse(after) as StoredGroup);
    await this.remember(chatId, { id: `left:${chatId}`, from: this.me, mine: true, text: "", at: stamp(this.opts.now()), kind: "left", about: this.me });
    await this.end(g2, "left", [...new Set(others.map((l) => l.key))]);
  }

  /** Marks a chat ended on this device and drops its MLS secrets. */
  private async end(g: StoredGroup, how: "left" | "removed", members: string[]): Promise<void> {
    g.ended = how;
    g.waiting = false;
    g.members = members;
    g.state = "";
    g.mailboxes = [];
    await this.store.set(`group:${g.id}`, JSON.stringify(g));
  }

  /** Records joins and removals between two states as messages in the conversation. */
  private async noteChanges(g: StoredGroup, before: ClientState, after: ClientState, at: string | null): Promise<void> {
    const was = new Set(leaves(before).map((l) => l.key));
    const now = new Set(leaves(after).map((l) => l.key));
    const time = at ?? stamp(this.opts.now());
    for (const k of now) if (!was.has(k) && k !== this.me) await this.remember(g.id, { id: `join:${g.id}:${k}:${time}`, from: k, mine: false, text: "", at: time, kind: "joined", about: k });
    for (const k of was)
      if (!now.has(k)) {
        if (!g.left.includes(k)) await this.remember(g.id, { id: `rm:${g.id}:${k}:${time}`, from: k, mine: false, text: "", at: time, kind: "removed", about: k });
        g.left = g.left.filter((x) => x !== k);
      }
  }

  /** Sends a text message. */
  async sendText(chatId: string, text: string): Promise<ChatMessage> {
    const t = text.replace(/\r\n?/g, "\n").normalize("NFC").trim();
    if (!t) throw new MessengerError("too_long", "Empty message");
    if ([...t].length > MAX_TEXT) throw new MessengerError("too_long", `Messages are at most ${MAX_TEXT} characters`);
    return this.sendPayload(chatId, { v: 1, type: "text", text: t });
  }

  /**
   * Sends a photo or file with an optional caption: the parts first, then the header, so that receivers see the
   * message once, complete. The bytes are kept on this device for showing it here.
   */
  async sendFile(chatId: string, file: OutgoingFile): Promise<ChatMessage> {
    if (file.bytes.length === 0 || file.bytes.length > MAX_FILE_BYTES) throw new MessengerError("file_too_large", `Files are at most ${MAX_FILE_BYTES} bytes`);
    const caption = (file.caption ?? "").replace(/\r\n?/g, "\n").normalize("NFC").trim();
    if ([...caption].length > MAX_TEXT) throw new MessengerError("too_long", `Messages are at most ${MAX_TEXT} characters`);
    const idBytes = randomBytes(16);
    const id = toHex(idBytes);
    const parts = Math.ceil(file.bytes.length / PART_BYTES);
    const header: FileHeader = { v: 1, type: "file", id, name: cleanName(file.name), mime: cleanMime(file.mime), size: file.bytes.length, parts, sha256: toHex(sha256(file.bytes)), caption };
    if (file.width && file.height) Object.assign(header, { width: Math.round(file.width), height: Math.round(file.height) });
    await this.store.set(`blob:${id}`, toBase64url(file.bytes));
    const frames: Uint8Array[] = [];
    for (let i = 0; i < parts; i++) {
      const frame = new Uint8Array(19 + Math.min(PART_BYTES, file.bytes.length - i * PART_BYTES));
      frame[0] = PART_MAGIC;
      frame.set(idBytes, 1);
      frame[17] = i >> 8;
      frame[18] = i & 0xff;
      frame.set(file.bytes.subarray(i * PART_BYTES, (i + 1) * PART_BYTES), 19);
      frames.push(frame);
    }
    await this.sendMany(chatId, frames);
    const msg = await this.sendPayload(chatId, header);
    return { ...msg, file: { ...fileInfo(header), ready: true } };
  }

  /**
   * Sends several application messages with one load of the chat state. The state is saved every few messages, so
   * that an interruption never leads to a ratchet generation being used twice without the reuse guard.
   */
  private async sendMany(chatId: string, messages: Uint8Array[]): Promise<void> {
    let { g, state } = await this.loadGroup(chatId);
    if (state.groupActiveState.kind !== "active") throw new MessengerError("ended", "This chat cannot be written to");
    const box = await this.epochMailbox(state);
    for (let i = 0; i < messages.length; i++) {
      const r = await createApplicationMessage({ context: this.context, state, message: messages[i]! });
      r.consumed.forEach(zeroOutUint8Array);
      state = r.newState;
      if (i % 8 === 0) await this.saveGroup(g, state); // saved before the message leaves
      g.seen.push(await this.send(box, encode(mlsMessageEncoder, r.message)));
    }
    await this.saveGroup(g, state);
  }

  /** The bytes of a file in a chat, once all its parts arrived. */
  async fileData(fileId: string): Promise<Uint8Array | null> {
    const b = await this.store.get(`blob:${fileId}`);
    return b ? fromBase64url(b) : null;
  }

  private async sendPayload(chatId: string, payload: Payload): Promise<ChatMessage> {
    const id = await this.sendBytes(chatId, utf8(JSON.stringify(payload)));
    const text = payload.type === "text" ? payload.text : payload.type === "file" ? payload.caption : "";
    const msg: ChatMessage = { id, from: this.me, mine: true, text, at: stamp(this.opts.now()), kind: "text" };
    if (payload.type === "file") msg.file = { ...fileInfo(payload), ready: (await this.store.get(`blob:${payload.id}`)) !== null };
    if (payload.type === "text" || payload.type === "file") await this.remember(chatId, msg);
    return msg;
  }

  private async sendBytes(chatId: string, bytes: Uint8Array): Promise<string> {
    const { g, state } = await this.loadGroup(chatId);
    if (state.groupActiveState.kind !== "active") throw new MessengerError("ended", "This chat cannot be written to");
    const box = await this.epochMailbox(state);
    const r = await createApplicationMessage({ context: this.context, state, message: bytes });
    r.consumed.forEach(zeroOutUint8Array);
    const id = await this.send(box, encode(mlsMessageEncoder, r.message));
    g.seen.push(id);
    await this.saveGroup(g, r.newState);
    return id;
  }

  /** Keeps one received part; assembles the file when the header and every part are here and the hash matches. */
  private async receivePart(fileId: string, index: number, data: Uint8Array): Promise<void> {
    if (await this.store.get(`blob:${fileId}`)) return;
    await this.store.set(`part:${fileId}:${String(index).padStart(5, "0")}`, toBase64url(data));
    await this.assemble(fileId);
  }

  private async assemble(fileId: string): Promise<void> {
    const raw = await this.store.get(`file:${fileId}`);
    if (!raw) return;
    const h = JSON.parse(raw) as FileHeader;
    const parts = await this.store.list(`part:${fileId}:`);
    if (parts.length < h.parts) return;
    const bytes = new Uint8Array(h.size);
    let at = 0;
    for (const [, v] of parts.slice(0, h.parts)) {
      const p = fromBase64url(v);
      if (at + p.length > h.size) return;
      bytes.set(p, at);
      at += p.length;
    }
    for (const [k] of parts) await this.store.delete(k);
    if (at !== h.size || toHex(sha256(bytes)) !== h.sha256) return; // damaged: the message stays without its file
    await this.store.set(`blob:${fileId}`, toBase64url(bytes));
  }

  /** Keeps a message in the order this device saw it (claimed times can disagree between devices). */
  private async remember(chatId: string, m: ChatMessage): Promise<void> {
    const seq = Number((await this.store.get("msgseq")) ?? "0") + 1;
    await this.store.set("msgseq", String(seq));
    await this.store.set(`msg:${chatId}:${String(seq).padStart(12, "0")}`, JSON.stringify(m));
  }

  // -------------------------------------------------------------------------------------------------------------
  // Blocking (store requirements for user-generated content; nothing about it leaves this device)

  /**
   * Blocks a person or bot: their messages are no longer shown, chats where they are the only other member are left
   * and hidden, and new chats with only them are left as soon as they arrive. Groups with others go on; only their
   * messages are hidden. Nothing is sent to them or to the relay about the block itself.
   */
  async block(key: string): Promise<void> {
    await this.store.set(`blocked:${key}`, "1");
    for (const c of await this.chats({ includeBlocked: true })) {
      if (!c.ended && c.members.length > 0 && (await this.allBlocked(c.members))) await this.leave(c.id).catch(() => undefined);
    }
  }

  async unblock(key: string): Promise<void> {
    await this.store.delete(`blocked:${key}`);
  }

  async blocked(): Promise<string[]> {
    return (await this.store.list("blocked:")).map(([k]) => k.slice("blocked:".length));
  }

  private async isBlocked(key: string): Promise<boolean> {
    return (await this.store.get(`blocked:${key}`)) !== null;
  }

  private async allBlocked(members: string[]): Promise<boolean> {
    for (const k of members) if (!(await this.isBlocked(k))) return false;
    return true;
  }

  async messages(chatId: string): Promise<ChatMessage[]> {
    const out: ChatMessage[] = [];
    for (const [, v] of await this.store.list(`msg:${chatId}:`)) {
      const m = JSON.parse(v) as ChatMessage;
      if (!m.mine && (m.kind ?? "text") === "text" && (await this.isBlocked(m.from))) continue;
      if (m.file) m.file = { ...m.file, ready: (await this.store.get(`blob:${m.file.id}`)) !== null };
      out.push({ ...m, kind: m.kind ?? "text" });
    }
    return out;
  }

  /** Chats on this device, newest first. Chats whose only other members are blocked are left out unless asked for. */
  async chats(options: { includeBlocked?: boolean } = {}): Promise<Chat[]> {
    const out: Chat[] = [];
    for (const [, raw] of await this.store.list("group:")) {
      const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
      const state = g.ended || g.waiting ? null : decode(clientStateDecoder, fromBase64url(g.state));
      if (!g.ended && !g.waiting && !state) continue;
      const members = state ? [...new Set(leaves(state).map((l) => l.key))].filter((k) => k !== this.me) : g.members;
      const msgs = await this.messages(g.id);
      const last = [...msgs].reverse().find((m) => m.kind === "text") ?? msgs[msgs.length - 1] ?? null;
      if (!options.includeBlocked && members.length > 0 && (await this.allBlocked(members))) continue;
      out.push({ id: g.id, title: g.title, members, owner: state ? this.isCommitter(g, state) : false, ended: g.ended, waiting: g.waiting, last });
    }
    return out.sort((a, b) => ((a.last?.at ?? "") < (b.last?.at ?? "") ? 1 : -1));
  }

  /** Removes a chat and its messages from this device. Others keep theirs. */
  async forgetChat(chatId: string): Promise<void> {
    await this.store.delete(`group:${chatId}`);
    for (const [k, v] of await this.store.list(`msg:${chatId}:`)) {
      const file = (JSON.parse(v) as ChatMessage).file;
      if (file) for (const key of [`blob:${file.id}`, `file:${file.id}`]) await this.store.delete(key);
      await this.store.delete(k);
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Receiving

  /** Reads Welcomes and messages from the relay. Returns the messages that arrived. */
  async sync(): Promise<{ joined: string[]; received: { chat: string; message: ChatMessage }[] }> {
    const joined: string[] = [];
    for (const id of await this.readWelcomes()) {
      // A new chat with nobody but blocked members is left at once and not reported.
      const c = (await this.chats({ includeBlocked: true })).find((x) => x.id === id);
      if (c && c.members.length > 0 && (await this.allBlocked(c.members))) await this.leave(id).catch(() => undefined);
      else joined.push(id);
    }
    const received: { chat: string; message: ChatMessage }[] = [];
    for (const [, raw] of await this.store.list("group:")) {
      const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
      if (g.ended || g.waiting) continue;
      for (const m of await this.readGroup(g.id)) if (m.mine || !(await this.isBlocked(m.from))) received.push({ chat: g.id, message: m });
    }
    return { joined, received };
  }

  private async verifiedMessages(mailboxes: string[], after: string): Promise<{ events: { id: string; event: v2.Event<v2.MlsMessageBody> }[]; next: string; more: boolean }> {
    const network = await this.network();
    const res = await this.relay.list({ kind: "mls_message", mailboxes, after: after || undefined, limit: 200 });
    const events: { id: string; event: v2.Event<v2.MlsMessageBody> }[] = [];
    for (const value of res.events) {
      const r = v2.verifySignedEvent<v2.MlsMessageBody>(value, network);
      if (r.ok && r.event.kind === "mls_message" && mailboxes.includes(r.event.body.mailbox)) events.push({ id: r.id, event: r.event });
    }
    return { events: await this.joinParts(events), next: res.next, more: res.more };
  }

  private async readWelcomes(): Promise<string[]> {
    const kps = (await this.keyPackages()).filter((k) => Date.parse(k.expires_at) > this.opts.now().getTime());
    if (kps.length === 0) return [];
    const byBox = new Map(kps.map((k) => [k.mailbox, k]));
    let cursor = (await this.store.get("cursor:welcome")) ?? "";
    const joined: string[] = [];
    for (let page = 0; page < 20; page++) {
      const res = await this.verifiedMessages([...byBox.keys()], cursor);
      for (const { id, event } of res.events) {
        if (await this.store.get(`sent:${id}`)) continue;
        const kp = byBox.get(event.body.mailbox)!;
        const msg = decode(mlsMessageDecoder, fromBase64url(event.body.payload));
        if (!msg || msg.wireformat !== wireformats.mls_welcome) continue;
        try {
          const state = await joinGroup({
            context: this.context,
            welcome: msg.welcome,
            keyPackage: decode(keyPackageDecoder, fromBase64url(kp.public))!,
            privateKeys: decode(privateKeyPackageDecoder, fromBase64url(kp.private)) as PrivateKeyPackage,
          });
          const id = toHex(state.groupContext.groupId);
          const existing = await this.store.get(`group:${id}`);
          if (existing) {
            // A chat this device had: taken up again when it was waiting after a restore, or added back after it
            // ended. The history stays; the conversation goes on from the new state.
            const old = normalizeGroup(JSON.parse(existing) as StoredGroup);
            if (!old.waiting && !old.ended) continue;
            await this.saveGroup({ ...newGroup(id, old.title, this.opts.now()), seen: old.seen, replaces: old.replaces }, state);
          } else {
            await this.saveGroup(newGroup(id, null, this.opts.now()), state);
          }
          joined.push(id);
          if (!kp.used_at) {
            kp.used_at = stamp(this.opts.now());
            await this.store.set(`kp:${kp.ref}`, JSON.stringify(kp));
          }
        } catch {
          /* not for us, or damaged: ignore */
        }
      }
      cursor = res.next;
      await this.store.set("cursor:welcome", cursor);
      if (!res.more) break;
    }
    for (const id of joined) await this.learnRoles(id);
    // A used key package is replaced at once, so that the next person who starts a chat gets an unused one.
    if (joined.length) await this.publishKeyPackages().catch(() => 0);
    return joined;
  }

  private async learnRoles(chatId: string): Promise<void> {
    const { state } = await this.loadGroup(chatId);
    for (const key of new Set(leaves(state).map((l) => l.key))) {
      if (key !== this.me && !(await this.roleOf(key))) await this.fetchKeyPackage(key).catch(() => null);
    }
  }

  private async readGroup(chatId: string): Promise<ChatMessage[]> {
    let { g, state } = await this.loadGroup(chatId);
    const out: ChatMessage[] = [];
    // When a commit changes the epoch, the page is read again with the new epoch's mailbox from the same cursor;
    // events already handled are skipped by identifier.
    for (let round = 0; round < 50; round++) {
      const res = await this.verifiedMessages(g.mailboxes.map((m) => m.box), g.cursor);
      let epochChanged = false;
      for (const { id, event } of res.events) {
        if (g.seen.includes(id) || (await this.store.get(`sent:${id}`))) continue;
        g.seen.push(id);
        const msg = decode(mlsMessageDecoder, fromBase64url(event.body.payload));
        if (!msg || (msg.wireformat !== wireformats.mls_private_message && msg.wireformat !== wireformats.mls_public_message)) continue;
        try {
          const prev = state;
          const r = await processMessage({ context: this.context, state, message: msg });
          r.consumed.forEach(zeroOutUint8Array);
          const before = state.groupContext.epoch;
          state = r.newState;
          if (r.kind === "applicationMessage") {
            const sender = senderOf(state, r.senderLeafIndex);
            if (r.message[0] === PART_MAGIC && r.message.length > 19) {
              await this.receivePart(toHex(r.message.subarray(1, 17)), (r.message[17]! << 8) | r.message[18]!, r.message.slice(19));
              continue;
            }
            const payload = parsePayload(r.message);
            const mine = sender?.key === this.me;
            if (payload?.type === "file" && sender) {
              await this.store.set(`file:${payload.id}`, JSON.stringify(payload));
              await this.assemble(payload.id);
              const ready = (await this.store.get(`blob:${payload.id}`)) !== null;
              const m: ChatMessage = { id, from: sender.key, mine, text: payload.caption, at: event.created_at, kind: "text", file: { ...fileInfo(payload), ready } };
              await this.remember(chatId, m);
              out.push(m);
            } else if (payload?.type === "text" && sender) {
              const m: ChatMessage = { id, from: sender.key, mine, text: payload.text, at: event.created_at, kind: "text" };
              await this.remember(chatId, m);
              out.push(m);
            } else if (payload?.type === "title") g.title = payload.title;
            else if (payload?.type === "leave" && sender && mine) {
              // Another device of this person left the chat: so does this one.
              await this.remember(chatId, { id, from: sender.key, mine: true, text: "", at: event.created_at, kind: "left", about: sender.key });
              await this.end(g, "left", [...new Set(leaves(state).map((l) => l.key))].filter((k) => k !== this.me));
              return out;
            } else if (payload?.type === "leave" && sender && !g.left.includes(sender.key)) {
              g.left.push(sender.key);
              const m: ChatMessage = { id, from: sender.key, mine: false, text: "", at: event.created_at, kind: "left", about: sender.key };
              await this.remember(chatId, m);
              out.push(m);
            } else if (payload?.type === "retire" && sender) {
              // Only a device of the same person can retire a device.
              const target = `${sender.key}/${payload.device}`;
              if (leaves(state).some((l) => l.key === sender.key && l.device === payload.device) && !g.retired.includes(target)) g.retired.push(target);
            }
          } else if (state.groupActiveState.kind === "removedFromGroup") {
            // A removed member's epoch does not advance; ts-mls marks the state instead.
            await this.remember(chatId, { id, from: this.me, mine: true, text: "", at: event.created_at, kind: "removed", about: this.me });
            await this.end(g, "removed", [...new Set(leaves(prev).map((l) => l.key))].filter((k) => k !== this.me));
            return out;
          } else if (state.groupContext.epoch !== before) {
            await this.noteChanges(g, prev, state, event.created_at);
            epochChanged = true;
            await this.saveGroup(g, state);
            ({ g, state } = await this.loadGroup(chatId));
            break;
          }
        } catch {
          /* undecryptable or out of order: skip */
        }
      }
      if (epochChanged) continue;
      g.cursor = res.next;
      await this.saveGroup(g, state);
      if (res.more) continue;
      // A copy restored from backup still holds the old device's state: it retires that device and waits for the
      // committer to add it as the new one. Its first message is protected by MLS's reuse guard (RFC 9420 Section 6.3.1).
      if (g.replaces) {
        const old = g.replaces;
        g.replaces = null;
        await this.saveGroup(g, state);
        if (leaves(state).length > 1) await this.sendPayload(chatId, { v: 1, type: "retire", device: old }).catch(() => null);
        const after = normalizeGroup(JSON.parse((await this.store.get(`group:${chatId}`))!) as StoredGroup);
        await this.store.set(`group:${chatId}`, JSON.stringify({ ...after, state: "", waiting: true, members: [...new Set(leaves(state).map((l) => l.key))].filter((k) => k !== this.me) }));
        return out;
      }
      if (!this.isCommitter(g, state)) break;
      // The committer removes members who announced that they leave; this may be a member who just took over.
      const leaving = g.left.filter((k) => leaves(state).some((l) => l.key === k));
      if (leaving.length > 0) {
        state = await this.commitRemovals(g, state, leaving);
        continue;
      }
      const epoch = state.groupContext.epoch;
      state = await this.upkeep(g, state, g.retired.length > 0);
      if (state.groupContext.epoch !== epoch) continue;
      break;
    }
    return out;
  }
}

/** Devices in the chat with their leaf indexes, from the ratchet tree. */
function leaves(state: ClientState): { index: number; key: string; device: string | null }[] {
  const out: { index: number; key: string; device: string | null }[] = [];
  state.ratchetTree.forEach((node, i) => {
    if (i % 2 !== 0 || !node || node.nodeType !== nodeTypes.leaf) return;
    const id = parseIdentity((node.leaf.credential as { identity?: Uint8Array }).identity);
    if (id) out.push({ index: i / 2, ...id });
  });
  return out;
}

/** The device that commits: the lowest leaf whose person has not announced leaving and which is not retired. */
function committerLeaf(state: ClientState, g: StoredGroup): number | null {
  return leaves(state).find((l) => !g.left.includes(l.key) && !(l.device && g.retired.includes(`${l.key}/${l.device}`)))?.index ?? null;
}

function newGroup(id: string, title: string | null, now: Date): StoredGroup {
  return { id, state: "", title, left: [], retired: [], waiting: false, replaces: null, checked: stamp(now), ended: null, members: [], mailboxes: [], cursor: "", seen: [] };
}

/** Older stored chats lack some fields. */
function normalizeGroup(g: StoredGroup): StoredGroup {
  return { ...g, left: g.left ?? [], retired: g.retired ?? [], waiting: g.waiting ?? false, replaces: g.replaces ?? null, checked: g.checked ?? "", ended: g.ended ?? null, members: g.members ?? [] };
}

/**
 * The store was restored onto another installation. Key packages and the Welcome cursor belong to the old device and
 * are dropped; each chat keeps its history and its old state just long enough to retire the old device.
 */
async function becomeNewDevice(store: MessengerStore, oldDevice: string): Promise<void> {
  for (const [k] of await store.list("kp:")) await store.delete(k);
  await store.delete("cursor:welcome");
  for (const [k, raw] of await store.list("group:")) {
    const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
    if (g.ended || g.waiting) continue;
    await store.set(k, JSON.stringify({ ...g, replaces: oldDevice }));
  }
}

function senderOf(state: ClientState, leafIndex: number): { key: string; device: string | null } | null {
  try {
    return parseIdentity((getCredentialFromLeafIndex(state.ratchetTree, leafIndex as never) as { identity?: Uint8Array }).identity);
  } catch {
    return null;
  }
}

function parsePayload(bytes: Uint8Array): Payload | null {
  try {
    const p = JSON.parse(fromUtf8(bytes)) as Payload;
    if (p.v !== 1) return null;
    if (p.type === "text" && typeof p.text === "string" && p.text.length > 0) return p;
    if (p.type === "title" && typeof p.title === "string") return p;
    if (p.type === "leave") return p;
    if (p.type === "retire" && typeof p.device === "string" && /^[A-Za-z0-9_-]{22}$/.test(p.device)) return p;
    if (
      p.type === "file" &&
      typeof p.id === "string" && /^[0-9a-f]{32}$/.test(p.id) &&
      typeof p.name === "string" && typeof p.mime === "string" && typeof p.caption === "string" &&
      Number.isSafeInteger(p.size) && p.size > 0 && p.size <= MAX_FILE_BYTES &&
      Number.isSafeInteger(p.parts) && p.parts === Math.ceil(p.size / PART_BYTES) &&
      typeof p.sha256 === "string" && /^[0-9a-f]{64}$/.test(p.sha256)
    )
      return { ...p, name: cleanName(p.name), mime: cleanMime(p.mime) };
    return null;
  } catch {
    return null;
  }
}

function fileInfo(h: FileHeader): Omit<FileInfo, "ready"> {
  const info: Omit<FileInfo, "ready"> = { id: h.id, name: h.name, mime: h.mime, size: h.size };
  if (Number.isSafeInteger(h.width) && Number.isSafeInteger(h.height) && h.width! > 0 && h.height! > 0) Object.assign(info, { width: h.width, height: h.height });
  return info;
}

/** A file name for showing: no path, no control characters, at most 120 characters. */
function cleanName(name: string): string {
  const n = name.normalize("NFC").replace(/[\u0000-\u001f\u007f/\\]/g, "").trim().slice(0, 120);
  return n || "file";
}

/** Only well-formed media types; anything else is shown as a plain file. */
function cleanMime(mime: string): string {
  return /^[a-z]+\/[a-z0-9.+-]{1,64}$/.test(mime) ? mime : "application/octet-stream";
}

function fromHexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
