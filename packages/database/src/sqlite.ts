/** SQLite adapter for the Cloudflare-independent reference deployment (Node.js, better-sqlite3). */

import BetterSqlite3 from "better-sqlite3";
import type { SqlDatabase, SqlStatement, SqlValue } from "./index.js";

export class SqliteDatabase implements SqlDatabase {
  readonly dialect = "sqlite" as const;
  readonly raw: BetterSqlite3.Database;

  constructor(path: string) {
    this.raw = new BetterSqlite3(path);
    this.raw.pragma("journal_mode = WAL");
    this.raw.pragma("foreign_keys = ON");
    this.raw.pragma("busy_timeout = 5000");
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    return { changes: this.raw.prepare(sql).run(...params).changes };
  }

  async all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.raw.prepare(sql).all(...params) as T[];
  }

  async first<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    return (this.raw.prepare(sql).get(...params) as T | undefined) ?? null;
  }

  async batch(statements: SqlStatement[]): Promise<number[]> {
    const tx = this.raw.transaction((list: SqlStatement[]) => list.map((s) => this.raw.prepare(s.sql).run(...(s.params ?? [])).changes));
    return tx(statements);
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  close(): void {
    this.raw.close();
  }
}
