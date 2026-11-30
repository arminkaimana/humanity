import type { SqlDatabase } from "@humanity/database";

export class SettingsStore {
  constructor(private readonly db: SqlDatabase) {}

  async get<T>(key: string, fallback: T): Promise<T> {
    const row = await this.db.first<{ value: string }>("SELECT value FROM settings WHERE key = ?", [key]);
    if (!row) return fallback;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return fallback;
    }
  }

  async set(key: string, value: unknown): Promise<void> {
    await this.db.run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [key, JSON.stringify(value)]);
  }
}
