/**
 * Two separate databases on the device.
 *
 * - The personal database holds private notes, memories held before publication and settings. Nothing in it is ever
 *   turned into an HMP event except a public memory the person explicitly signs.
 * - The Guardian database holds only verified public HMP 2 events copied from relays, in the same tables the node uses,
 *   so it can be deleted as a whole without touching anything personal.
 */
import { initialMigrations, migrate, type Migration, type SqlDatabase } from "@humanity/database";

export const PERSONAL_MIGRATIONS: Migration[] = [
  {
    id: "app_0001_personal",
    sql: `
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  search_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX notes_updated ON notes (updated_at);

-- Signed public memories held on the device during the withdrawal window (SPECIFICATION Section 6.3).
CREATE TABLE held_memories (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hold_until TEXT NOT NULL,
  state TEXT NOT NULL,
  relay TEXT,
  result_json TEXT
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
];

const hmp2 = initialMigrations.find((m) => m.id === "0007_hmp2");
if (!hmp2) throw new Error("HMP 2 node migration not found");
export const GUARDIAN_MIGRATIONS: Migration[] = [hmp2];

export async function preparePersonal(db: SqlDatabase): Promise<void> {
  await migrate(db, PERSONAL_MIGRATIONS);
}

export async function prepareGuardian(db: SqlDatabase): Promise<void> {
  await migrate(db, GUARDIAN_MIGRATIONS);
}
