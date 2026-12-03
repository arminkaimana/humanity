/**
 * Two separate databases on the device.
 *
 * - The personal database holds private notes, private letters, memories held before publication and settings. Nothing in it is ever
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
  {
    id: "app_0002_letters",
    sql: `
-- Private letters to the future (SPECIFICATION Section 9): sealed on this device until the date the writer chose.
-- They are never turned into HMP events and never sent anywhere.
CREATE TABLE letters (
  id TEXT PRIMARY KEY,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at TEXT NOT NULL,
  open_at TEXT NOT NULL,
  opened_at TEXT
);
CREATE INDEX letters_open ON letters (open_at);
`,
  },
  {
    id: "app_0003_sealed_letters",
    sql: `
-- Letters sealed into the network (HIP-0002). The writer's private record: the text, the letter codes, the time key
-- that opens the letter early, and the letter's own author key that can retract it. Only the signed event is sent.
CREATE TABLE sealed_letters (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,
  open_at TEXT NOT NULL,
  codes_json TEXT NOT NULL,
  time_key TEXT NOT NULL,
  author_secret TEXT NOT NULL,
  created_at TEXT NOT NULL,
  hold_until TEXT NOT NULL,
  state TEXT NOT NULL,
  relay TEXT,
  result_json TEXT,
  opened_at TEXT
);

-- Letters addressed to this person, found by link or code. content_json stays NULL until the letter opens.
CREATE TABLE received_letters (
  id TEXT PRIMARY KEY,
  network TEXT NOT NULL,
  signed_json TEXT NOT NULL,
  code TEXT NOT NULL,
  open_at TEXT NOT NULL,
  content_json TEXT,
  added_at TEXT NOT NULL
);
`,
  },
  {
    id: "app_0004_messenger",
    sql: `
-- The messenger's state (HIP-0003): the messaging key, MLS group state, key packages waiting for Welcomes, contacts
-- named on this device and received messages. Kept only here; it is never part of a transfer, because MLS state
-- must not be used on two devices at once.
CREATE TABLE messenger_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`,
  },
  {
    id: "app_0005_cloud_notes",
    sql: `
-- Notes in the person's own cloud (HIP-0002 Section 6). Deleted notes leave a tombstone so that the deletion reaches
-- the cloud and other devices; note_sync records the version of each note last agreed with the cloud.
CREATE TABLE note_tombstones (
  id TEXT PRIMARY KEY,
  deleted_at TEXT NOT NULL
);
CREATE TABLE note_sync (
  id TEXT PRIMARY KEY,
  synced_at TEXT NOT NULL
);
`,
  },
];

const hmp2 = initialMigrations.filter((m) => m.id === "0007_hmp2" || m.id === "0008_hmp2_transient" || m.id === "0009_hmp2_author_id");
if (hmp2.length !== 3) throw new Error("HMP 2 node migrations not found");
export const GUARDIAN_MIGRATIONS: Migration[] = hmp2;

export async function preparePersonal(db: SqlDatabase): Promise<void> {
  await migrate(db, PERSONAL_MIGRATIONS);
}

export async function prepareGuardian(db: SqlDatabase): Promise<void> {
  await migrate(db, GUARDIAN_MIGRATIONS);
}
