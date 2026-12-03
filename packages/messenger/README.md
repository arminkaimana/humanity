# @humanity/messenger

Messaging over HMP ([HIP-0003](../../docs/hips/hip-0003-messaging-over-hmp.md)): MLS (RFC 9420, through [ts-mls](https://github.com/LukaJCB/ts-mls)) carried in transient HMP events that expire from Relays and are never archived. The same code runs in the app and in bots.

**Not audited.** ts-mls has not had an independent security review, and neither has this package. Interoperability with OpenMLS, which has been audited, is tested in `test/interop.test.ts` (see `tools/mls-interop`).

## A bot in a few lines

```ts
import { HttpRelay, MemoryStore, Messenger } from "@humanity/messenger";

const bot = await Messenger.open(new MemoryStore(), new HttpRelay("https://relay.example.org"), { role: "bot" });
await bot.publishKeyPackages();
console.log(bot.link()); // open this contact link in the app to start a chat

for (;;) {
  const { received } = await bot.sync();
  for (const { chat, message } of received) if (message.kind === "text") await bot.sendText(chat, `You said: ${message.text}`);
  await new Promise((r) => setTimeout(r, 3000));
}
```

`examples/echo-bot.ts` is a complete bot that keeps its state in a file:

```bash
npx tsx examples/echo-bot.ts http://127.0.0.1:8870 ./echo-bot-state.json
```

A bot is an ordinary member of the chats it is added to and reads everything sent there; the app says so in every such chat. Bots cannot publish memories or seal letters for anyone.

## What it does

- **Identity.** A messaging key (composite ML-DSA-65 + Ed25519, HIP-0004) per person, used for nothing else. A person is known by its `key_id`: MLS credentials and contact cards (`humanity://contact/…`, version 2) carry the `key_id` and the relay, never a name. Each `mls_message` is signed with a fresh Ed25519 key.
- **Key packages** are published as `key_package` events signed by the messaging key; the MLS credential names that key, and receivers check it.
- **Messages** are `mls_message` events signed with a fresh key each, in mailboxes derived from MLS secrets (a Welcome mailbox per KeyPackage, a group mailbox per epoch).
- **Cipher suite 0xF018** (X-Wing, ChaCha20-Poly1305, SHA-256, ML-DSA-65; HIP-0004). It runs without WebCrypto (Hermes in React Native): hashing, ML-DSA and the AEAD come from ts-mls's noble provider, HPKE from hpke-js with its X-Wing KEM, and HMAC, HKDF and random bytes from `@noble/hashes`. A test checks that it interoperates with ts-mls's standard implementation. The OpenMLS interop test uses classical suite 3, because OpenMLS has no ML-DSA suite yet.
- **Blocking.** `block(key)` hides a person's messages, leaves chats with only them and ignores new ones; it stays on the device (HIP-0003 Section 7, requirement 3).
- **Messages in parts.** An MLS message longer than 16384 bytes (a Welcome with several post-quantum members, for example) is sent as up to 64 parts and reassembled by SHA-256, with false parts ignored (HMP-2 Section 4.10).

## Members, leaving and removal

- One member manages each chat: the one at the lowest leaf of the MLS tree who has not announced leaving. At first that is the creator. Every member computes the same answer from the same state, so concurrent commits cannot occur.
- That member adds people (`addMembers`) and removes them (`removeMembers`). A removed member's device notices, marks the chat ended and drops its secrets.
- Several devices per person (HIP-0003 Section 5.1): open the messenger on each device with the same messaging key (`identitySecret`) and an `installation` identifier that is never backed up. Every device of a person joins their chats; `devices()` lists them and `retireDevice()` removes a lost one from every chat. A store restored onto another installation becomes a new device that keeps its history.
- Anyone can leave (`leave`): an encrypted "leave" message, after which the device drops the chat's secrets and keeps the history. The managing member removes the leaver when it reads the message; if the creator leaves, the next member takes over and does it.
- `sync()` returns membership changes as messages of kind `joined`, `left` and `removed`, besides `text`.

## Current limits

- One relay per messenger. MLS state lives on one device and is never moved: each device is its own member.
- Files up to 320000 bytes (`sendFile`, `fileData`; HIP-0003 Section 5.2). No push notifications yet (HIP-0003 Section 12).
