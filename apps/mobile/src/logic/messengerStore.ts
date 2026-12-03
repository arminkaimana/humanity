/** The messenger's key-value state in the personal database (table messenger_kv). */
import type { SqlDatabase } from "@humanity/database";
import type { MessengerStore } from "@humanity/messenger";

export class SqlMessengerStore implements MessengerStore {
  constructor(private readonly db: SqlDatabase) {}

  async get(key: string): Promise<string | null> {
    return (await this.db.first<{ value: string }>("SELECT value FROM messenger_kv WHERE key = ?", [key]))?.value ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    await this.db.run("INSERT INTO messenger_kv (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, value]);
  }

  async delete(key: string): Promise<void> {
    await this.db.run("DELETE FROM messenger_kv WHERE key = ?", [key]);
  }

  async list(prefix: string): Promise<[string, string][]> {
    // Range over the primary key: every key that starts with the prefix sorts between prefix and prefix + U+FFFF.
    const rows = await this.db.all<{ key: string; value: string }>("SELECT key, value FROM messenger_kv WHERE key >= ? AND key < ? ORDER BY key", [prefix, prefix + "￿"]);
    return rows.map((r) => [r.key, r.value]);
  }
}
