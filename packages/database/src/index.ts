/**
 * Portable SQL access for SQLite (reference deployment) and Cloudflare D1 (initial deployment).
 *
 * D1 has no interactive transactions, so the interface exposes only atomic batches.
 * State transitions are written as conditional updates (compare-and-set) so they are idempotent.
 */

export type SqlValue = string | number | null | Uint8Array;

export interface SqlStatement {
  sql: string;
  params?: SqlValue[];
}

export interface SqlDatabase {
  readonly dialect: "sqlite" | "d1";
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  first<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T | null>;
  /** Executes all statements atomically. Returns the number of changed rows per statement. */
  batch(statements: SqlStatement[]): Promise<number[]>;
  /** Executes a multi-statement SQL script (migrations only). */
  exec(sql: string): Promise<void>;
}

export interface Migration {
  id: string;
  sql: string;
}

export async function migrate(db: SqlDatabase, migrations: Migration[]): Promise<string[]> {
  await db.exec("CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at TEXT NOT NULL)");
  const applied = new Set((await db.all<{ id: string }>("SELECT id FROM schema_migrations")).map((r) => r.id));
  const done: string[] = [];
  for (const m of [...migrations].sort((a, b) => a.id.localeCompare(b.id))) {
    if (applied.has(m.id)) continue;
    await db.exec(m.sql);
    await db.run("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)", [m.id, new Date().toISOString()]);
    done.push(m.id);
  }
  return done;
}

/** Minimal structural type of a Cloudflare D1 binding (avoids a hard dependency on workers-types). */
export interface D1Like {
  prepare(sql: string): D1StatementLike;
  batch(statements: D1StatementLike[]): Promise<{ meta?: { changes?: number } }[]>;
  exec(sql: string): Promise<unknown>;
}

export interface D1StatementLike {
  bind(...values: unknown[]): D1StatementLike;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T>(): Promise<{ results?: T[] }>;
  first<T>(): Promise<T | null>;
}

export class D1Database implements SqlDatabase {
  readonly dialect = "d1" as const;
  constructor(private readonly d1: D1Like) {}

  private stmt(sql: string, params: SqlValue[] = []): D1StatementLike {
    const s = this.d1.prepare(sql);
    return params.length > 0 ? s.bind(...params) : s;
  }

  async run(sql: string, params?: SqlValue[]): Promise<{ changes: number }> {
    const r = await this.stmt(sql, params).run();
    return { changes: r.meta?.changes ?? 0 };
  }

  async all<T>(sql: string, params?: SqlValue[]): Promise<T[]> {
    return (await this.stmt(sql, params).all<T>()).results ?? [];
  }

  async first<T>(sql: string, params?: SqlValue[]): Promise<T | null> {
    return this.stmt(sql, params).first<T>();
  }

  async batch(statements: SqlStatement[]): Promise<number[]> {
    if (statements.length === 0) return [];
    const results = await this.d1.batch(statements.map((s) => this.stmt(s.sql, s.params)));
    return results.map((r) => r.meta?.changes ?? 0);
  }

  async exec(sql: string): Promise<void> {
    // D1 exec does not accept comments spanning lines reliably; strip SQL comments first.
    const cleaned = sql
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");
    for (const statement of cleaned.split(";").map((s) => s.trim()).filter(Boolean)) {
      await this.d1.prepare(statement).run();
    }
  }
}

export { initialMigrations } from "./migrations.js";
