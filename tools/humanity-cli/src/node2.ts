/**
 * Humanity Node for HMP 2 (docs/specification/HMP-2.md Sections 8–10): one program with Relay and Guardian modes,
 * on Node.js + SQLite, plus the client commands that create, hold and publish events.
 *
 * Nothing here needs an account, a Cloudflare account, a genesis file or anyone's permission.
 */

import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { DEFAULT_CALENDARS, EsploraHeaderSource, hmp2, systemClock, type Clock } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { generateKeyPair, parseStrictJson, randomBytes, toHex, v2, type KeyPair } from "@humanity/protocol";
import { createRelayApp } from "@humanity/server";
import { CliError, readJsonFile, readKeyFile, resolveFrom, writeJsonFile, writeKeyFile } from "./files.js";

export interface Hmp2NodeConfig {
  type: "hmp2_node";
  network: string;
  mode: "relay" | "guardian";
  label: string | null;
  data_dir: string;
  host: string;
  port: number;
  /** Other relays and Guardians to copy events from. */
  peers: string[];
  scope: { kinds: v2.EventKind[] | null; segment_bits: number; segments: number[] };
  quota_mb: number | null;
  sync_minutes: number;
  accept_submissions: boolean;
  policy: {
    min_difficulty: Partial<Record<v2.EventKind, number>>;
    default_min_difficulty: number;
    daily_limit_per_client: number;
    max_future_seconds: number;
    text: string;
    retention: string;
    filter_lists: string[];
  };
  /** Key that signs this node's manifests and peer hints. */
  node_key: string;
  manifest_minutes: number | null;
  timestamps: { enabled: boolean; calendars: string[]; esplora_url: string | null; batch_minutes: number };
}

export function defaultNodeConfig(network: string, mode: "relay" | "guardian"): Hmp2NodeConfig {
  return {
    type: "hmp2_node",
    network,
    mode,
    label: null,
    data_dir: "data",
    host: "127.0.0.1",
    port: mode === "relay" ? 8870 : 8871,
    peers: [],
    scope: { kinds: null, segment_bits: 0, segments: [] },
    quota_mb: null,
    sync_minutes: 60,
    accept_submissions: mode === "relay",
    policy: {
      min_difficulty: { memory: v2.RECOMMENDED_MEMORY_DIFFICULTY },
      default_min_difficulty: 8,
      daily_limit_per_client: 200,
      max_future_seconds: 600,
      text: "Accepts every valid HMP 2 event of this network, subject to the minimum difficulty and rate limits.",
      retention: "Keeps accepted events indefinitely unless retracted by their author or covered by an applied filter list.",
      filter_lists: [],
    },
    node_key: "keys/node.key.json",
    manifest_minutes: mode === "guardian" ? 24 * 60 : null,
    timestamps: { enabled: false, calendars: DEFAULT_CALENDARS, esplora_url: null, batch_minutes: 60 },
  };
}

function parseSegments(spec: string | undefined): { segment_bits: number; segments: number[] } {
  if (!spec) return { segment_bits: 0, segments: [] };
  const m = /^([0-9]{1,2}):([0-9]+(?:,[0-9]+)*)$/.exec(spec);
  if (!m) throw new CliError("--segments must look like BITS:SEG,SEG (for example 4:0,7)");
  const bits = Number(m[1]);
  const segments = [...new Set(m[2]!.split(",").map(Number))].sort((a, b) => a - b);
  if (bits < 1 || bits > 16 || segments.some((s) => s >= 2 ** bits)) throw new CliError("segment bits must be 1..16 and segments below 2^bits");
  return { segment_bits: bits, segments };
}

export interface InitOptions {
  dir: string;
  network: string;
  mode: "relay" | "guardian";
  peers?: string[];
  segments?: string;
  quotaMb?: number | null;
  port?: number;
  host?: string;
  label?: string | null;
  minDifficulty?: number;
  timestamps?: boolean;
}

/** Prepares a node directory: node.json, a node key (mode 0600) and README.txt. */
export function initNode(o: InitOptions): { config: string; key: KeyPair } {
  if (!/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(o.network)) throw new CliError("Invalid network name");
  const dir = resolve(o.dir);
  const configPath = join(dir, "node.json");
  if (existsSync(configPath)) throw new CliError(`${configPath} already exists`);
  mkdirSync(join(dir, "data"), { recursive: true });
  const cfg = defaultNodeConfig(o.network, o.mode);
  cfg.peers = (o.peers ?? []).map((p) => p.replace(/\/$/, ""));
  cfg.scope = { kinds: null, ...parseSegments(o.segments) };
  cfg.quota_mb = o.quotaMb ?? null;
  if (o.port) cfg.port = o.port;
  if (o.host) cfg.host = o.host;
  cfg.label = o.label ?? null;
  if (o.minDifficulty !== undefined) cfg.policy.min_difficulty = { memory: o.minDifficulty };
  if (o.minDifficulty !== undefined) cfg.policy.default_min_difficulty = Math.min(cfg.policy.default_min_difficulty, o.minDifficulty);
  cfg.timestamps.enabled = Boolean(o.timestamps);
  const key = writeKeyFile(join(dir, cfg.node_key), `HMP 2 ${o.mode} node key (${o.network})`);
  writeJsonFile(configPath, cfg);
  writeFileSync(
    join(dir, "README.txt"),
    [
      `HMP 2 ${o.mode} node for the network "${o.network}"`,
      "",
      `Node key id: ${key.keyId}`,
      "keys/node.key.json is SECRET (mode 0600). It signs this node's manifests and peer hints only; it cannot change any event.",
      "",
      "Start:            humanity node start --config node.json",
      "Copy once:        humanity node sync --config node.json",
      "Status:           humanity node status --config node.json",
      "Export a copy:    humanity node export --config node.json --out ./hmp2-archive",
      "Verify a copy:    humanity archive verify --dir ./hmp2-archive",
      o.mode === "guardian" ? "Sign manifests:   humanity node manifest --config node.json" : "Announce:         humanity node announce --config node.json --endpoint https://HOST --to RELAY_URL",
      "",
      "Edit node.json to change peers, segments, the storage limit, the policy or timestamping.",
      "",
    ].join("\n"),
  );
  return { config: configPath, key };
}

function abuseSecret(dataDir: string): string {
  const path = join(dataDir, "abuse-secret");
  if (!existsSync(path)) {
    writeFileSync(path, toHex(randomBytes(32)) + "\n", { mode: 0o600 });
    chmodSync(path, 0o600);
  }
  return readFileSync(path, "utf8").trim();
}

export interface NodeServices {
  config: Hmp2NodeConfig;
  db: SqliteDatabase;
  relay: hmp2.RelayService;
  timestamps: hmp2.TimestampService;
  guardian: hmp2.GuardianSync;
  key: KeyPair;
  close(): void;
}

export async function openNode(configPath: string, opts: { clock?: Clock; fetchFn?: typeof fetch } = {}): Promise<NodeServices> {
  const config = readJsonFile<Hmp2NodeConfig>(configPath);
  if (config.type !== "hmp2_node") throw new CliError(`${configPath} is not an HMP 2 node configuration`);
  const base = resolve(configPath);
  const dataDir = resolveFrom(base, config.data_dir);
  mkdirSync(dataDir, { recursive: true });
  const db = new SqliteDatabase(join(dataDir, "hmp2.sqlite"));
  await migrate(db, initialMigrations);
  const clock = opts.clock ?? systemClock;
  const policy: hmp2.RelayPolicy = {
    ...hmp2.defaultRelayPolicy(config.network, abuseSecret(dataDir)),
    minDifficulty: config.policy.min_difficulty,
    defaultMinDifficulty: config.policy.default_min_difficulty,
    dailyLimitPerClient: config.policy.daily_limit_per_client,
    maxFutureSeconds: config.policy.max_future_seconds,
    policy: config.policy.text,
    retention: config.policy.retention,
    filterLists: config.policy.filter_lists,
  };
  const key = readKeyFile(resolveFrom(base, config.node_key));
  policy.operatorKey = key.publicKey;
  const relay = new hmp2.RelayService(db, policy, clock);
  const fetchFn = opts.fetchFn ?? fetch;
  const timestamps = new hmp2.TimestampService({
    db,
    network: config.network,
    clock,
    calendars: config.timestamps.calendars,
    fetchFn: config.timestamps.enabled ? (fetchFn as never) : null,
    headers: config.timestamps.esplora_url ? new EsploraHeaderSource(config.timestamps.esplora_url) : null,
    minConfirmations: 6,
  });
  const peers = config.peers.map((p) => new hmp2.HttpRelayClient(p, fetchFn as never));
  const guardian = new hmp2.GuardianSync(
    relay.store,
    peers,
    { kinds: config.scope.kinds ?? undefined, segmentBits: config.scope.segment_bits, segments: config.scope.segments },
    clock,
    config.quota_mb === null ? null : config.quota_mb * 1024 * 1024,
  );
  return { config, db, relay, timestamps, guardian, key, close: () => db.close() };
}

export interface RunningHmp2Node {
  url: string;
  services: NodeServices;
  stop(): Promise<void>;
}

/** Runs the node: HTTP interface, periodic sync from peers, timestamp batching and manifests. */
export async function startNode(configPath: string, opts: { quiet?: boolean; port?: number } = {}): Promise<RunningHmp2Node> {
  const s = await openNode(configPath);
  const log = (msg: string, extra: Record<string, unknown> = {}) => {
    if (!opts.quiet) console.log(JSON.stringify({ time: new Date().toISOString(), msg, ...extra }));
  };
  const app = createRelayApp({
    relay: s.relay,
    timestamps: s.timestamps,
    acceptSubmissions: s.config.accept_submissions,
    clientIdentifier: (c) => c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ?? "local",
    label: s.config.label ?? undefined,
  });
  const { server, url } = await new Promise<{ server: ServerType; url: string }>((done) => {
    const srv = serve({ fetch: app.fetch, hostname: s.config.host, port: opts.port ?? s.config.port }, (info) => done({ server: srv, url: `http://${s.config.host}:${info.port}` }));
  });
  log("node listening", { url, network: s.config.network, mode: s.config.mode });
  const timers: ReturnType<typeof setInterval>[] = [];
  const every = (minutes: number, fn: () => Promise<unknown>) => {
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try {
        await fn();
      } catch (error) {
        log("task failed", { error: (error as Error).message.slice(0, 300) });
      } finally {
        running = false;
      }
    };
    void run();
    timers.push(setInterval(run, Math.max(1, minutes) * 60_000));
  };
  if (s.config.peers.length > 0) every(s.config.sync_minutes, async () => log("sync", (await s.guardian.syncOnce()) as never));
  if (s.config.timestamps.enabled) {
    every(s.config.timestamps.batch_minutes, async () => {
      const roots = await s.timestamps.prepare();
      const submitted = await s.timestamps.submit();
      const refreshed = await s.timestamps.refresh();
      log("timestamps", { prepared: roots.length, submitted: submitted.length, refreshed: refreshed.length });
    });
  }
  if (s.config.manifest_minutes) every(s.config.manifest_minutes, async () => log("manifests", { count: (await s.guardian.publishManifests(s.key, s.config.label)).length }));
  return {
    url,
    services: s,
    stop: async () => {
      for (const t of timers) clearInterval(t);
      await new Promise<void>((done) => server.close(() => done()));
      s.close();
    },
  };
}

function writeTree(dir: string, files: Map<string, Uint8Array>): void {
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new CliError(`${dir} is not empty`);
  for (const [path, bytes] of files) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  }
}

export function readTree(base: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.set(relative(base, p).split("\\").join("/"), new Uint8Array(readFileSync(p)));
    }
  };
  walk(base);
  return out;
}

export async function exportNode(configPath: string, outDir: string): Promise<v2.ArchiveReport> {
  const s = await openNode(configPath);
  try {
    const files = await hmp2.exportArchiveV2(s.relay.store, s.timestamps);
    writeTree(resolve(outDir), files);
    return v2.verifyArchiveV2(files);
  } finally {
    s.close();
  }
}

export async function importIntoNode(configPath: string, dir: string): Promise<hmp2.ImportReport> {
  const s = await openNode(configPath);
  try {
    return await hmp2.importArchiveV2(s.relay.store, readTree(resolve(dir)));
  } finally {
    s.close();
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Client commands: create, hold, publish (HMP-2 Section 10.2)

export const WITHDRAWAL_WINDOW_HOURS = 24;

export interface PendingEvent {
  type: "hmp2_pending_event";
  /** The author may publish only after this time, unless they explicitly choose to publish earlier. */
  hold_until: string;
  id: string;
  signed: v2.SignedEvent;
  notice: string;
}

export const PUBLICATION_NOTICE =
  "Publishing makes this memory public. Anyone may copy it and keep it indefinitely. The author key shown in the event is public, and events signed with the same key can be linked. A retraction asks holders to stop serving the memory but cannot force them. Nothing guarantees eternal storage. Until you publish, the memory exists only in this file; delete the file to withdraw it.";

export interface MemoryOptions {
  network: string;
  content: string;
  language: string;
  category: string;
  identityType: "anonymous" | "pseudonym" | "self_declared_name";
  displayName: string | null;
  authorship: "human" | "ai_assisted" | "undisclosed" | "transcribed";
  recipient: { type: "next_generation" | "future_year" | "all_future_generations"; year: number | null };
  country: string | null;
  region: string | null;
  note: string | null;
  difficulty: number;
  prev: string | null;
  holdHours: number;
  key: KeyPair | null;
}

const normalize = (t: string) => t.replace(/\r\n?/g, "\n").normalize("NFC").trim();
const line = (t: string | null) => (t === null ? null : normalize(t).replace(/\s+/g, " ") || null);

/** Creates, mines and signs a memory, and returns it as a pending event held on this device. */
export function createMemory(o: MemoryOptions): { pending: PendingEvent; key: KeyPair; freshKey: boolean } {
  const freshKey = o.key === null;
  const key = o.key ?? generateKeyPair();
  const body: v2.MemoryBody = {
    language: o.language,
    display_name: o.identityType === "anonymous" ? null : line(o.displayName),
    identity_type: o.identityType,
    authorship: o.authorship,
    assisted_by: null,
    origin: o.country || o.region ? { country: o.country ?? null, region: line(o.region) } : null,
    recipient: o.recipient,
    category: o.category as v2.MemoryBody["category"],
    content: normalize(o.content),
    context_note: o.note ? normalize(o.note) : null,
    lineage: null,
  };
  const { id, signed } = v2.createEvent({ network: o.network, kind: "memory", body, difficulty: o.difficulty, prev: o.prev }, key.secretKey, key.publicKey);
  const check = v2.verifySignedEvent(signed);
  if (!check.ok) throw new CliError(`The memory is not valid: ${check.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
  const hold = new Date(Date.now() + o.holdHours * 3600_000).toISOString().replace(/\.\d{3}Z$/, "Z");
  return { pending: { type: "hmp2_pending_event", hold_until: hold, id, signed: signed as v2.SignedEvent, notice: PUBLICATION_NOTICE }, key, freshKey };
}

/** Wraps any signed event (retraction, rotation, peer hint) as pending, with no hold. */
export function pendingFor(signed: v2.SignedEvent, id: string): PendingEvent {
  return { type: "hmp2_pending_event", hold_until: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"), id, signed, notice: PUBLICATION_NOTICE };
}

export function readEventFile(path: string): { signed: v2.SignedEvent; hold_until: string | null } {
  const value = parseStrictJson(readFileSync(path, "utf8")) as Record<string, unknown>;
  if (value.type === "hmp2_pending_event") return { signed: value.signed as v2.SignedEvent, hold_until: String(value.hold_until) };
  return { signed: value as unknown as v2.SignedEvent, hold_until: null };
}

/** Sends a held event to relays. Refuses before the end of the withdrawal window unless `now` is set. */
export async function publishEvent(
  path: string,
  relays: string[],
  opts: { now?: boolean; fetchFn?: typeof fetch } = {},
): Promise<{ id: string; results: { relay: string; status: number; body: unknown }[] }> {
  const { signed, hold_until } = readEventFile(path);
  const r = v2.verifySignedEvent(signed);
  if (!r.ok) throw new CliError(`The event does not verify: ${r.issues.map((i) => i.code).join(", ")}`, 1);
  if (hold_until && Date.parse(hold_until) > Date.now() && !opts.now) {
    throw new CliError(`This event is held on this device until ${hold_until} (withdrawal window). Delete the file to withdraw it, or publish earlier with --now.`);
  }
  const results = [];
  for (const relay of relays) {
    const client = new hmp2.HttpRelayClient(relay, (opts.fetchFn ?? fetch) as never);
    try {
      results.push({ relay: client.name, ...(await client.submit(signed)) });
    } catch (error) {
      results.push({ relay: client.name, status: 0, body: { error: (error as Error).message } });
    }
  }
  return { id: r.id, results };
}

export function savePending(path: string, pending: PendingEvent): void {
  if (existsSync(path)) throw new CliError(`Refusing to overwrite ${path}`);
  mkdirSync(dirname(resolve(path)), { recursive: true });
  writeFileSync(path, JSON.stringify(pending, null, 2) + "\n");
}

export function saveKey(path: string, key: KeyPair, label: string): void {
  writeKeyFile(path, label, key);
}

