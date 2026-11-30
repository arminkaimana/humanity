/** The portable SqlDatabase interface of @humanity/database on top of expo-sqlite. */
import type { SqlDatabase, SqlStatement, SqlValue } from "@humanity/database";
import * as SQLite from "expo-sqlite";

type Bind = SQLite.SQLiteBindParams;

export class ExpoSqlDatabase implements SqlDatabase {
  readonly dialect = "sqlite" as const;
  private constructor(private readonly db: SQLite.SQLiteDatabase) {}

  static async open(name: string): Promise<ExpoSqlDatabase> {
    const db = await SQLite.openDatabaseAsync(name);
    await db.execAsync("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    return new ExpoSqlDatabase(db);
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const r = await this.db.runAsync(sql, params as Bind);
    return { changes: r.changes };
  }

  all<T>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    return this.db.getAllAsync<T>(sql, params as Bind);
  }

  first<T>(sql: string, params: SqlValue[] = []): Promise<T | null> {
    return this.db.getFirstAsync<T>(sql, params as Bind);
  }

  async batch(statements: SqlStatement[]): Promise<number[]> {
    const out: number[] = [];
    await this.db.withExclusiveTransactionAsync(async (txn) => {
      for (const s of statements) out.push((await txn.runAsync(s.sql, (s.params ?? []) as Bind)).changes);
    });
    return out;
  }

  exec(sql: string): Promise<void> {
    return this.db.execAsync(sql);
  }
}
