/**
 * A messenger over HMP (HIP-0003). MLS (RFC 9420, ts-mls) does the cryptography; HMP carries it:
 *
 * - The person's messaging key (Ed25519) signs `key_package` events. Each KeyPackage's basic credential is that key.
 * - Every MLS message travels as an `mls_message` signed with a fresh key, in a mailbox that names no one:
 *   Welcomes go to HEX(domain_hash("HMP:MAILBOX:2", KeyPackageRef)), and everything in an epoch to
 *   HEX(MLS-Exporter("HMP mailbox 2", "", 32)) of that epoch.
 * - One member commits: the one at the lowest leaf of the tree who has not announced leaving. At first that is the
 *   creator; if the creator leaves, the next member takes over. Everyone computes the same answer from the same
 *   state, so concurrent commits, which MLS would have to resolve, do not happen. Others send only application
 *   messages; leaving is an application message ("leave") after which the committer removes the member.
 *
 * The same class runs in the app and in bots; the platform supplies a store and a relay.
 */
import { fromBase64url, generateKeyPair, toBase64url, toHex, utf8, fromUtf8, v2, type KeyPair } from "@humanity/protocol";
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
  /** The time the sender claims (event created_at). */
  at: string;
  /** "text" for messages; the others are changes of membership shown in the conversation. */
  kind: "text" | "joined" | "left" | "removed";
  /** For membership changes: the member concerned. */
  about?: string;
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
  last: ChatMessage | null;
}

export interface MessengerOptions {
  role?: Role;
  now?: () => Date;
  /** How long published key packages stay valid; at most 90 days. */
  keyPackageDays?: number;
  /** How long messages stay on Relays; at most 30 days. */
  messageDays?: number;
}

/** Application content inside MLS. Never visible outside the MLS ciphertext. */
type Payload = { v: 1; type: "text"; text: string } | { v: 1; type: "title"; title: string } | { v: 1; type: "leave" };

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
const stamp = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const MAX_TEXT = 4000;

/** Accepts basic credentials whose identity is an Ed25519 messaging key. The key packages that carry them are signed by that key. */
const authService: AuthenticationService = {
  batchSize: 64,
  async validateCredentialBatch(batches) {
    for (const batch of batches)
      for (const item of batch) {
        const c = item.credential as { credentialType: number; identity?: Uint8Array };
        if (c.credentialType !== defaultCredentialTypes.basic || !c.identity || c.identity.length !== 32 || !v2.isPublicKey(toBase64url(c.identity))) {
          return { kind: "error", error: "credential is not an HMP messaging key" };
        }
      }
    return { kind: "ok" };
  },
};

export class MessengerError extends Error {
  constructor(
    readonly code: "no_key_package" | "relay" | "not_owner" | "too_long" | "unknown_chat" | "ended" | "not_member",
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
    private readonly cs: CiphersuiteImpl,
    private readonly opts: Required<MessengerOptions>,
  ) {}

  /** Opens the messenger kept in `store`, creating a messaging key the first time. */
  static async open(store: MessengerStore, relay: MessagingRelay, options: MessengerOptions = {}): Promise<Messenger> {
    let secret = await store.get("identity");
    if (!secret) {
      secret = generateKeyPair().secretKey;
      await store.set("identity", secret);
    }
    const opts: Required<MessengerOptions> = { role: "person", now: () => new Date(), keyPackageDays: 60, messageDays: 30, ...options };
    if (opts.keyPackageDays > v2.MESSAGING_LIMITS.maxKeyPackageDays || opts.messageDays > v2.MESSAGING_LIMITS.maxMessageDays) throw new RangeError("expiry beyond HMP limits");
    return new Messenger(store, relay, v2.keyPairFromSecret(secret), await mlsSuite(), opts);
  }

  private get context(): MlsContext {
    return { cipherSuite: this.cs, authService };
  }

  /** The card others scan or open to start a conversation with this messenger. */
  card(): ContactCard {
    return { key: this.identity.publicKey, relays: [this.relay.baseUrl] };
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

  /** Sends one MLS message to a mailbox, signed with a fresh key (HMP-2 Section 4.10). */
  private async send(mailbox: string, mlsMessage: Uint8Array): Promise<string> {
    const body: v2.MlsMessageBody = { scheme: v2.MLS_SCHEME, mailbox, payload: toBase64url(mlsMessage), expires_at: stamp(new Date(this.opts.now().getTime() + this.opts.messageDays * DAY)) };
    return this.publish("mls_message", body, generateKeyPair());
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
      const kp = await generateKeyPackage({ credential: { credentialType: defaultCredentialTypes.basic, identity: fromBase64url(this.identity.publicKey, 32) }, cipherSuite: this.cs });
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
    const network = await this.network();
    const now = this.opts.now();
    const found: { kp: KeyPackage; role: Role; created: string }[] = [];
    let after: string | undefined;
    for (let page = 0; page < 10; page++) {
      const res = await this.relay.list({ kind: "key_package", author: key, after, limit: 200 });
      for (const value of res.events) {
        const r = v2.verifySignedEvent<v2.KeyPackageBody>(value, network);
        if (!r.ok || r.event.kind !== "key_package" || r.event.author !== key) continue;
        const b = r.event.body;
        if (b.cipher_suite !== MLS_CIPHER_SUITE || v2.isExpired(b, now)) continue;
        const kp = decode(keyPackageDecoder, fromBase64url(b.key_package));
        const id = (kp?.leafNode.credential as { identity?: Uint8Array } | undefined)?.identity;
        // The credential must name the key that signed the event.
        if (!kp || !id || toBase64url(id) !== key) continue;
        found.push({ kp, role: b.role, created: r.event.created_at });
      }
      if (!res.more) break;
      after = res.next;
    }
    found.sort((a, b) => (a.created < b.created ? 1 : -1));
    const best = found[0];
    if (!best) return null;
    await this.store.set(`role:${key}`, best.role);
    return { keyPackage: best.kp, role: best.role };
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
    const own = await generateKeyPackage({ credential: { credentialType: defaultCredentialTypes.basic, identity: fromBase64url(this.identity.publicKey, 32) }, cipherSuite: this.cs });
    const groupId = randomBytes(16);
    const state = await createGroup({ context: this.context, groupId, keyPackage: own.publicPackage, privateKeyPackage: own.privatePackage });
    const g: StoredGroup = { id: toHex(groupId), state: "", title, left: [], ended: null, members: [], mailboxes: [], cursor: "", seen: [] };
    await this.saveGroup(g, state);
    if (keys.length > 0) await this.addMembers(g.id, keys);
    if (title) await this.sendPayload(g.id, { v: 1, type: "title", title });
    return g.id;
  }

  private isCommitter(g: StoredGroup, state: ClientState): boolean {
    return committerKey(state, g.left) === this.identity.publicKey;
  }

  /** Adds members. Only the chat's committer can (see the top of this file). */
  async addMembers(chatId: string, keys: string[]): Promise<void> {
    let { g, state } = await this.loadGroup(chatId);
    if (!this.isCommitter(g, state)) throw new MessengerError("not_owner", "Only the chat's committer adds people to it");
    const proposals = [];
    const refs: string[] = [];
    for (const key of keys) {
      const found = await this.fetchKeyPackage(key);
      if (!found) throw new MessengerError("no_key_package", `No key package found for ${key}`);
      proposals.push(await processKeyPackage({ context: this.context, state, keyPackage: found.keyPackage }));
      refs.push(toHex(await makeKeyPackageRef(found.keyPackage, this.cs.hash)));
    }
    const oldBox = await this.epochMailbox(state);
    const result = await createCommit({ context: this.context, state, extraProposals: proposals, ratchetTreeExtension: true });
    result.consumed.forEach(zeroOutUint8Array);
    // Existing members learn of the change in the old epoch's mailbox; each new member finds the Welcome in theirs.
    if (getGroupMembers(state).length > 1) {
      const commitId = await this.send(oldBox, encode(mlsMessageEncoder, result.commit));
      g.seen.push(commitId);
    }
    const welcome = encode(mlsMessageEncoder, result.welcome!);
    for (const ref of refs) await this.send(v2.welcomeMailbox(fromHexBytes(ref)), welcome);
    await this.noteChanges(g, state, result.newState, null);
    state = result.newState;
    await this.saveGroup(g, state);
  }

  /** Removes members. Only the chat's committer can. Removed members can no longer read anything sent afterwards. */
  async removeMembers(chatId: string, keys: string[]): Promise<void> {
    const { g, state } = await this.loadGroup(chatId);
    if (!this.isCommitter(g, state)) throw new MessengerError("not_owner", "Only the chat's committer removes people from it");
    const present = leaves(state);
    for (const k of keys) if (k === this.identity.publicKey || !present.some((l) => l.key === k)) throw new MessengerError("not_member", "Not a member that can be removed");
    await this.commitRemovals(g, state, keys);
  }

  private async commitRemovals(g: StoredGroup, state: ClientState, keys: string[]): Promise<ClientState> {
    const targets = leaves(state).filter((l) => keys.includes(l.key) && l.key !== this.identity.publicKey);
    if (targets.length === 0) return state;
    const oldBox = await this.epochMailbox(state);
    const result = await createCommit({
      context: this.context,
      state,
      extraProposals: targets.map((l) => ({ proposalType: defaultProposalTypes.remove, remove: { removed: l.index } })),
    });
    result.consumed.forEach(zeroOutUint8Array);
    g.seen.push(await this.send(oldBox, encode(mlsMessageEncoder, result.commit)));
    await this.noteChanges(g, state, result.newState, null);
    await this.saveGroup(g, result.newState);
    return result.newState;
  }

  /**
   * Leaves a chat: tells the others, then forgets the chat's secrets on this device. The history stays readable here.
   * The committer removes this member from the group when it reads the message.
   */
  async leave(chatId: string): Promise<void> {
    const { state } = await this.loadGroup(chatId);
    const others = leaves(state).filter((l) => l.key !== this.identity.publicKey);
    if (others.length > 0) await this.sendPayload(chatId, { v: 1, type: "leave" });
    const after = (await this.store.get(`group:${chatId}`))!;
    const g2 = normalizeGroup(JSON.parse(after) as StoredGroup);
    await this.remember(chatId, { id: `left:${chatId}`, from: this.identity.publicKey, mine: true, text: "", at: stamp(this.opts.now()), kind: "left", about: this.identity.publicKey });
    await this.end(g2, "left", others.map((l) => l.key));
  }

  /** Marks a chat ended on this device and drops its MLS secrets. */
  private async end(g: StoredGroup, how: "left" | "removed", members: string[]): Promise<void> {
    g.ended = how;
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
    for (const k of now) if (!was.has(k) && k !== this.identity.publicKey) await this.remember(g.id, { id: `join:${g.id}:${k}:${time}`, from: k, mine: false, text: "", at: time, kind: "joined", about: k });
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

  private async sendPayload(chatId: string, payload: Payload): Promise<ChatMessage> {
    const { g, state } = await this.loadGroup(chatId);
    if (state.groupActiveState.kind !== "active") throw new MessengerError("ended", "This chat cannot be written to");
    const box = await this.epochMailbox(state);
    const r = await createApplicationMessage({ context: this.context, state, message: utf8(JSON.stringify(payload)) });
    r.consumed.forEach(zeroOutUint8Array);
    const id = await this.send(box, encode(mlsMessageEncoder, r.message));
    g.seen.push(id);
    await this.saveGroup(g, r.newState);
    const msg: ChatMessage = { id, from: this.identity.publicKey, mine: true, text: payload.type === "text" ? payload.text : "", at: stamp(this.opts.now()), kind: "text" };
    if (payload.type === "text") await this.remember(chatId, msg);
    return msg;
  }

  /** Keeps a message in the order this device saw it (claimed times can disagree between devices). */
  private async remember(chatId: string, m: ChatMessage): Promise<void> {
    const seq = Number((await this.store.get("msgseq")) ?? "0") + 1;
    await this.store.set("msgseq", String(seq));
    await this.store.set(`msg:${chatId}:${String(seq).padStart(12, "0")}`, JSON.stringify(m));
  }

  async messages(chatId: string): Promise<ChatMessage[]> {
    return (await this.store.list(`msg:${chatId}:`)).map(([, v]) => {
      const m = JSON.parse(v) as ChatMessage;
      return { ...m, kind: m.kind ?? "text" };
    });
  }

  async chats(): Promise<Chat[]> {
    const out: Chat[] = [];
    for (const [, raw] of await this.store.list("group:")) {
      const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
      const state = g.ended ? null : decode(clientStateDecoder, fromBase64url(g.state));
      if (!g.ended && !state) continue;
      const members = state ? leaves(state).map((l) => l.key).filter((k) => k !== this.identity.publicKey) : g.members;
      const msgs = await this.messages(g.id);
      const last = [...msgs].reverse().find((m) => m.kind === "text") ?? msgs[msgs.length - 1] ?? null;
      out.push({ id: g.id, title: g.title, members, owner: state ? this.isCommitter(g, state) : false, ended: g.ended, last });
    }
    return out.sort((a, b) => ((a.last?.at ?? "") < (b.last?.at ?? "") ? 1 : -1));
  }

  /** Removes a chat and its messages from this device. Others keep theirs. */
  async forgetChat(chatId: string): Promise<void> {
    await this.store.delete(`group:${chatId}`);
    for (const [k] of await this.store.list(`msg:${chatId}:`)) await this.store.delete(k);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Receiving

  /** Reads Welcomes and messages from the relay. Returns the messages that arrived. */
  async sync(): Promise<{ joined: string[]; received: { chat: string; message: ChatMessage }[] }> {
    const joined = await this.readWelcomes();
    const received: { chat: string; message: ChatMessage }[] = [];
    for (const [, raw] of await this.store.list("group:")) {
      const g = normalizeGroup(JSON.parse(raw) as StoredGroup);
      if (g.ended) continue;
      for (const m of await this.readGroup(g.id)) received.push({ chat: g.id, message: m });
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
    return { events, next: res.next, more: res.more };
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
          if (await this.store.get(`group:${id}`)) continue;
          await this.saveGroup({ id, state: "", title: null, left: [], ended: null, members: [], mailboxes: [], cursor: "", seen: [] }, state);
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
    for (const l of getGroupMembers(state)) {
      const key = toBase64url((l.credential as { identity: Uint8Array }).identity);
      if (key !== this.identity.publicKey && !(await this.roleOf(key))) await this.fetchKeyPackage(key).catch(() => null);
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
            const sender = senderKey(state, r.senderLeafIndex);
            const payload = parsePayload(r.message);
            if (payload?.type === "text" && sender) {
              const m: ChatMessage = { id, from: sender, mine: false, text: payload.text, at: event.created_at, kind: "text" };
              await this.remember(chatId, m);
              out.push(m);
            } else if (payload?.type === "title") g.title = payload.title;
            else if (payload?.type === "leave" && sender && !g.left.includes(sender)) {
              g.left.push(sender);
              const m: ChatMessage = { id, from: sender, mine: false, text: "", at: event.created_at, kind: "left", about: sender };
              await this.remember(chatId, m);
              out.push(m);
            }
          } else if (state.groupActiveState.kind === "removedFromGroup") {
            // A removed member's epoch does not advance; ts-mls marks the state instead.
            await this.remember(chatId, { id, from: this.identity.publicKey, mine: true, text: "", at: event.created_at, kind: "removed", about: this.identity.publicKey });
            await this.end(g, "removed", leaves(prev).map((l) => l.key).filter((k) => k !== this.identity.publicKey));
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
      // The committer removes members who announced that they leave; this may be a member who just took over.
      const leaving = g.left.filter((k) => leaves(state).some((l) => l.key === k));
      if (leaving.length > 0 && this.isCommitter(g, state)) {
        state = await this.commitRemovals(g, state, leaving);
        continue;
      }
      break;
    }
    return out;
  }
}

/** Members with their leaf indexes, from the ratchet tree. */
function leaves(state: ClientState): { index: number; key: string }[] {
  const out: { index: number; key: string }[] = [];
  state.ratchetTree.forEach((node, i) => {
    if (i % 2 === 0 && node && node.nodeType === nodeTypes.leaf) out.push({ index: i / 2, key: toBase64url((node.leaf.credential as { identity: Uint8Array }).identity) });
  });
  return out;
}

/** The member who commits: the lowest leaf among members who have not announced leaving. */
function committerKey(state: ClientState, left: string[]): string | null {
  return leaves(state).find((l) => !left.includes(l.key))?.key ?? null;
}

/** Older stored chats (before leaving was possible) lack some fields. */
function normalizeGroup(g: StoredGroup): StoredGroup {
  return { ...g, left: g.left ?? [], ended: g.ended ?? null, members: g.members ?? [] };
}

function senderKey(state: ClientState, leafIndex: number): string | null {
  try {
    const c = getCredentialFromLeafIndex(state.ratchetTree, leafIndex as never) as { identity?: Uint8Array };
    return c.identity ? toBase64url(c.identity) : null;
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
    return null;
  } catch {
    return null;
  }
}

function fromHexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}
