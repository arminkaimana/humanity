/**
 * A minimal bot for the HUMANITY messenger (HIP-0003 Section 6): it answers every message with the same text.
 *
 *   pnpm --filter @humanity/messenger exec tsx examples/echo-bot.ts <relay URL> <state file>
 *
 * The bot is an ordinary MLS member with role "bot". It prints its contact link; open that link in the app to start
 * a chat. Its state (messaging key, MLS groups) is kept in the state file; keep that file private.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { HttpRelay, Messenger, type MessengerStore } from "../src/index.js";

/** A JSON file as the bot's store. */
class FileStore implements MessengerStore {
  private data: Record<string, string>;
  constructor(private readonly path: string) {
    this.data = existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as Record<string, string>) : {};
  }
  private save() {
    writeFileSync(this.path, JSON.stringify(this.data), { mode: 0o600 });
  }
  async get(key: string) {
    return this.data[key] ?? null;
  }
  async set(key: string, value: string) {
    this.data[key] = value;
    this.save();
  }
  async delete(key: string) {
    delete this.data[key];
    this.save();
  }
  async list(prefix: string) {
    return Object.entries(this.data)
      .filter(([k]) => k.startsWith(prefix))
      .sort(([a], [b]) => (a < b ? -1 : 1));
  }
}

const [relayUrl, statePath] = process.argv.slice(2);
if (!relayUrl || !statePath) {
  console.error("usage: echo-bot.ts <relay URL> <state file>");
  process.exit(2);
}

const bot = await Messenger.open(new FileStore(statePath), new HttpRelay(relayUrl), { role: "bot" });
await bot.publishKeyPackages();
console.log(`echo bot ready. Contact link:\n${bot.link()}`);

for (;;) {
  try {
    const { joined, received } = await bot.sync();
    for (const chat of joined) console.log(`joined chat ${chat}`);
    // Membership changes (joined, left, removed) arrive too; a bot answers only messages. A file is sent back once
    // all its parts are here (usually in the same sync).
    for (const { chat, message } of received) {
      if (message.kind !== "text") continue;
      const bytes = message.file ? await bot.fileData(message.file.id) : null;
      if (message.file && bytes) await bot.sendFile(chat, { name: message.file.name, mime: message.file.mime, bytes, width: message.file.width, height: message.file.height, caption: `Echo: ${message.file.name}` });
      else if (message.text) await bot.sendText(chat, `Echo: ${message.text}`);
    }
    await bot.publishKeyPackages();
  } catch (e) {
    console.error((e as Error).message);
  }
  await new Promise((r) => setTimeout(r, 3000));
}
