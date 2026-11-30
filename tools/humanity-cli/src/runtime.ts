/**
 * Cloudflare-independent reference deployment (Specification Sections 6 Layer 7, 18.3):
 * Node.js + SQLite + filesystem object storage + standard HTTP. No Cloudflare account is needed.
 */

import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { serve, type ServerType } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import {
  AdminAuth,
  AnchoringService,
  DEFAULT_CALENDARS,
  EnrollmentService,
  EsploraHeaderSource,
  GuardianNode,
  HttpPeerSource,
  StorePeerSource,
  type PeerSource,
  HttpWitnessClient,
  PublicationCoordinator,
  ReadService,
  ReviewService,
  SubmissionService,
  WitnessService,
  defaultSettings,
  rebuildIndex,
  readGovernance,
  systemClock,
  validateConfig,
  writeGenesis,
  writeGovernance,
  type NodeConfig,
} from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import type { ModerationClassifier } from "@humanity/moderation";
import { computeGenesisHash, type GenesisManifest, type GovernanceTransitionCertificate } from "@humanity/protocol";
import { DisabledBotCheck, TurnstileBotCheck, createApp, createMirrorApp } from "@humanity/server";
import { FilesystemStore } from "@humanity/storage/fs";
import { getJson } from "@humanity/storage";
import { CliError, loadPinnedGenesis, readJsonFile, readKeyFile, resolveFrom, type GuardianNodeConfig, type PublisherNodeConfig, type WitnessNodeConfig } from "./files.js";

/** Archives every adopted moderation policy text next to the genesis file, after checking its digest (PROTOCOL.md 4.2). */
async function archivePolicies(store: FilesystemStore, genesis: GenesisManifest, genesisPath: string): Promise<void> {
  const { sha256, toHex } = await import("@humanity/protocol");
  for (const p of genesis.initial_epoch.moderation_policies) {
    const file = join(dirname(genesisPath), "policies", `${p.version}.txt`);
    if (!existsSync(file)) continue;
    const bytes = new Uint8Array(readFileSync(file));
    if (toHex(sha256(bytes)) !== p.digest) throw new CliError(`Policy file ${file} does not match the digest adopted in genesis`);
    await store.putImmutable(`governance/policies/${p.version}.txt`, bytes);
  }
}

export interface RunningNode {
  server: ServerType;
  stop(): Promise<void>;
  url: string;
}

function listen(fetch: (req: Request) => Response | Promise<Response>, host: string, port: number): Promise<{ server: ServerType; url: string }> {
  return new Promise((resolveListen) => {
    const server = serve({ fetch, hostname: host, port }, (info) => resolveListen({ server, url: `http://${host}:${info.port}` }));
  });
}

async function openDb(dataDir: string): Promise<SqliteDatabase> {
  mkdirSync(dataDir, { recursive: true });
  const db = new SqliteDatabase(join(dataDir, "humanity.sqlite"));
  await migrate(db, initialMigrations);
  return db;
}

async function loadTransitions(db: SqliteDatabase): Promise<GovernanceTransitionCertificate[]> {
  const rows = await db.all<{ certificate_json: string }>("SELECT certificate_json FROM governance_transitions ORDER BY to_epoch");
  return rows.map((r) => JSON.parse(r.certificate_json));
}

export async function importTransitions(db: SqliteDatabase, certs: GovernanceTransitionCertificate[]): Promise<void> {
  const { computeTransitionHash } = await import("@humanity/protocol");
  for (const c of certs) {
    await db.run("INSERT OR IGNORE INTO governance_transitions (to_epoch, transition_hash, certificate_json, created_at) VALUES (?, ?, ?, ?)", [
      c.transition.to_epoch,
      computeTransitionHash(c.transition),
      JSON.stringify(c),
      new Date().toISOString(),
    ]);
  }
}

export async function startPublisherNode(configPath: string, opts: { classifier?: ModerationClassifier | null; quiet?: boolean } = {}): Promise<RunningNode & { coordinator: PublicationCoordinator }> {
  const c = readJsonFile<PublisherNodeConfig>(configPath);
  const dataDir = resolveFrom(configPath, c.data_dir);
  const genesis = loadPinnedGenesis(resolveFrom(configPath, c.genesis_file), c.pinned_genesis_hash);
  const abuseSecret = process.env[c.abuse_secret_env];
  if (!abuseSecret) throw new CliError(`Environment variable ${c.abuse_secret_env} (abuse secret) is not set`);
  const base = defaultSettings(genesis.initial_epoch.moderation_policies[0]!, abuseSecret);
  const o = (c.settings ?? {}) as Partial<Record<keyof typeof base, object>>;
  const config: NodeConfig = {
    environment: c.environment,
    genesis,
    consentVersion: base.consentVersion,
    publication: { ...base.publication, ...o.publication },
    abuse: { ...base.abuse, ...o.abuse, abuseSecret },
    moderation: { ...base.moderation, ...o.moderation },
    retention: { ...base.retention, ...o.retention },
  };
  const errors = validateConfig(config);
  if (errors.length) throw new CliError(`Invalid configuration: ${errors.join("; ")}`);

  const db = await openDb(dataDir);
  const store = new FilesystemStore(join(dataDir, "archive"), "primary");
  await writeGenesis(store, genesis);
  await archivePolicies(store, genesis, resolveFrom(configPath, c.genesis_file));
  const transitions = async () => loadTransitions(db);
  await writeGovernance(store, await transitions());
  const publisher = c.publisher_key_file ? readKeyFile(resolveFrom(configPath, c.publisher_key_file)) : null;
  const moderator = c.moderator_key_file ? readKeyFile(resolveFrom(configPath, c.moderator_key_file)) : null;

  let classifier = opts.classifier ?? null;
  if (!classifier && c.classifier?.provider === "anthropic") {
    const { AnthropicModerationClassifier } = await import("@humanity/moderation/anthropic");
    classifier = new AnthropicModerationClassifier({ model: c.classifier.model });
  }
  if (!classifier && c.classifier?.provider === "workers-ai") {
    // Llama Guard 3 through the Workers AI REST API. Credentials come from the environment, never the config file.
    const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
    const token = process.env.CLOUDFLARE_AI_TOKEN;
    if (!accountId || !token) throw new CliError("classifier provider workers-ai needs CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN in the environment");
    const { WorkersAiModerationClassifier, workersAiRestRun } = await import("@humanity/moderation/workers-ai");
    classifier = new WorkersAiModerationClassifier({ run: workersAiRestRun(accountId, token), model: c.classifier.model });
  }
  const submissions = new SubmissionService(db, config, systemClock, moderator, classifier);
  const review = new ReviewService(db, config, systemClock, submissions);
  const isPaused = async () => (await db.first<{ value: string }>("SELECT value FROM operational_configuration WHERE key = 'publication_paused'"))?.value === "true";
  const enrollment = new EnrollmentService(db, config, systemClock, transitions);
  const coordinator = new PublicationCoordinator({
    db,
    config,
    clock: systemClock,
    publisher,
    witnesses: c.witnesses.map((w) => ({ name: w.name, url: w.url.replace(/\/$/, ""), client: new HttpWitnessClient(w.url.replace(/\/$/, "")) })),
    discoverWitnesses: c.witness_discovery === false ? undefined : () => enrollment.witnessEndpoints(),
    archiveStores: [store],
    transitions,
    isPaused,
  });
  const anchoring = new AnchoringService({
    db,
    store,
    clock: systemClock,
    networkId: genesis.network_id,
    calendars: c.anchoring.calendars.length ? c.anchoring.calendars : DEFAULT_CALENDARS,
    fetchFn: c.anchoring.enabled ? (fetch as never) : null,
    headers: c.anchoring.esplora_url ? new EsploraHeaderSource(c.anchoring.esplora_url) : null,
    minConfirmations: c.anchoring.min_confirmations,
  });
  const turnstileSecret = c.turnstile_secret_env ? process.env[c.turnstile_secret_env] : undefined;
  const app = createApp({
    config,
    db,
    store,
    submissions,
    review,
    read: new ReadService(db, store, config, transitions),
    adminAuth: new AdminAuth(db, systemClock),
    botCheck: turnstileSecret ? new TurnstileBotCheck(turnstileSecret) : new DisabledBotCheck(),
    transitions,
    coordinator,
    anchoring,
    enrollment,
    allowedOrigins: c.allowed_origins,
    clientIdentifier: (ctx) => ctx.req.header("x-forwarded-for")?.split(",")[0]?.trim() || (ctx.env as { incoming?: { socket?: { remoteAddress?: string } } })?.incoming?.socket?.remoteAddress || "unknown",
    publicationPaused: isPaused,
  });
  const webRoot = c.web_root ? resolveFrom(configPath, c.web_root) : null;
  if (webRoot && existsSync(webRoot)) {
    app.use("/*", serveStatic({ root: webRoot }));
    app.get("*", serveStatic({ path: join(webRoot, "index.html") }));
  }
  const { server, url } = await listen(app.fetch, c.listen.host, c.listen.port);
  const log = (m: unknown) => !opts.quiet && console.log(JSON.stringify(m));
  const timer = setInterval(async () => {
    try {
      const steps = await coordinator.drain(20);
      const meaningful = steps.filter((s) => s.action !== "none");
      if (meaningful.length) log({ level: "info", publication: meaningful });
      await anchoring.prepare();
      await anchoring.submit();
      await submissions.applyRetention();
    } catch (error) {
      log({ level: "error", message: (error as Error).message });
    }
  }, Math.max(5, c.tick_seconds) * 1000);
  const anchorTimer = setInterval(() => void anchoring.refresh().catch(() => undefined), 3600_000);
  log({ level: "info", message: `Publisher node listening on ${url}`, network: genesis.network_id, genesis_hash: computeGenesisHash(genesis) });
  return {
    server,
    url,
    coordinator,
    stop: async () => {
      clearInterval(timer);
      clearInterval(anchorTimer);
      await new Promise<void>((r) => server.close(() => r()));
      db.close();
    },
  };
}

export async function startWitnessNode(configPath: string, opts: { quiet?: boolean } = {}): Promise<RunningNode & { service: WitnessService }> {
  const c = readJsonFile<WitnessNodeConfig>(configPath);
  const dataDir = resolveFrom(configPath, c.data_dir);
  const genesis = loadPinnedGenesis(resolveFrom(configPath, c.genesis_file), c.pinned_genesis_hash);
  const db = await openDb(dataDir);
  const store = new FilesystemStore(join(dataDir, "archive"), "witness");
  await writeGenesis(store, genesis);
  const transitions = await loadTransitions(db);
  await writeGovernance(store, transitions);
  const key = readKeyFile(resolveFrom(configPath, c.witness_key_file));
  const service = new WitnessService(db, store, key, genesis, transitions, systemClock);
  const config: NodeConfig = { environment: "production", genesis, ...defaultSettings(genesis.initial_epoch.moderation_policies[0]!, "witness-node-has-no-submissions-xx") };
  const read = new ReadService(db, store, config, async () => loadTransitions(db));
  const { Hono } = await import("hono");
  const app = new Hono();
  const { AppError } = await import("@humanity/core");
  app.onError((err, ctx) => ctx.json({ error: { code: err instanceof AppError ? err.code : "internal_error", message: err.message } }, (err instanceof AppError ? err.status : 500) as 400));
  app.get("/v1/witness/status", async (ctx) => ctx.json(await service.status()));
  app.post("/v1/witness/proposals", async (ctx) => ctx.json(await service.propose(JSON.parse(await ctx.req.text()))));
  app.post("/v1/witness/certificates", async (ctx) => {
    await service.deliverCertificate(JSON.parse(await ctx.req.text()));
    return ctx.json({ ok: true });
  });
  app.get("/v1/network/genesis", (ctx) => ctx.json(genesis));
  app.get("/v1/governance/epochs", async (ctx) => ctx.json(await loadTransitions(db)));
  void read;
  const { server, url } = await listen(app.fetch, c.listen.host, c.listen.port);
  if (!opts.quiet) console.log(JSON.stringify({ level: "info", message: `Witness ${key.keyId.slice(0, 16)} listening on ${url}` }));
  return { server, url, service, stop: async () => void (await new Promise<void>((r) => server.close(() => r())), db.close()) };
}

export async function runGuardian(configPath: string, opts: { once?: boolean; quiet?: boolean } = {}) {
  const c = readJsonFile<GuardianNodeConfig>(configPath);
  const dataDir = resolveFrom(configPath, c.data_dir);
  const store = new FilesystemStore(join(dataDir, "archive"), "guardian");
  const key = c.guardian_key_file ? readKeyFile(resolveFrom(configPath, c.guardian_key_file)) : null;
  const guardian = new GuardianNode(store, c.pinned_genesis_hash, key);
  const urls = new Set(c.peers.map((u) => u.replace(/\/$/, "")));
  for (const f of c.peer_manifest_files ?? []) {
    const m = readJsonFile<{ type: string; peers: { url: string }[] }>(resolveFrom(configPath, f));
    if (m.type !== "peer_manifest") throw new CliError(`${f} is not a peer manifest`);
    for (const p of m.peers) if (/^https?:\/\//.test(p.url)) urls.add(p.url.replace(/\/$/, ""));
  }
  const peers: PeerSource[] = [
    ...(c.local_sources ?? []).map((p, i) => new StorePeerSource(`local-${i + 1}`, new FilesystemStore(resolveFrom(configPath, p)))),
    ...[...urls].map((u, i) => new HttpPeerSource(`peer-${i + 1}`, u)),
  ];
  const db = await openDb(dataDir);
  const syncOnce = async () => {
    const report = await guardian.sync(peers);
    const genesis = await getJson<GenesisManifest>(store, "genesis/genesis.json");
    if (genesis && report.ok) await rebuildIndex(db, store, genesis);
    if (!opts.quiet) console.log(JSON.stringify({ level: report.ok ? "info" : "warn", guardian_sync: report }));
    if (genesis && report.ok && key && c.report_to?.length) {
      // Signed availability receipts (Section 49.4): optional, and only after a fully verified sync.
      const receipt = await guardian.availabilityReceipt(genesis.network_id, new Date());
      for (const url of c.report_to) {
        const result = await postEnrollment(url, receipt).catch((error: Error) => ({ error: error.message }));
        if (!opts.quiet) console.log(JSON.stringify({ level: "error" in result ? "warn" : "info", availability_receipt: { to: url, ...result } }));
      }
    }
    return report;
  };
  const first = await syncOnce();
  if (opts.once) {
    db.close();
    return { report: first };
  }
  const genesis = await getJson<GenesisManifest>(store, "genesis/genesis.json");
  let running: RunningNode | null = null;
  if (c.listen && genesis && computeGenesisHash(genesis) === c.pinned_genesis_hash) {
    const config: NodeConfig = { environment: "production", genesis, ...defaultSettings(genesis.initial_epoch.moderation_policies[0]!, "guardian-node-has-no-submissions") };
    const read = new ReadService(db, store, config, () => readGovernance(store));
    const app = createMirrorApp({ config, read, transitions: () => readGovernance(store), label: key ? `guardian:${key.keyId.slice(0, 16)}` : "guardian" });
    const { server, url } = await listen(app.fetch, c.listen.host, c.listen.port);
    running = { server, url, stop: async () => void (await new Promise<void>((r) => server.close(() => r()))) };
    if (!opts.quiet) console.log(JSON.stringify({ level: "info", message: `Guardian mirror serving on ${url}` }));
  }
  const timer = setInterval(() => void syncOnce().catch(() => undefined), Math.max(1, c.sync_minutes) * 60_000);
  return { report: first, running, stop: async () => (clearInterval(timer), await running?.stop(), db.close()) };
}

/** Sends a signed enrollment record (candidacy, announcement or receipt) to a network's enrollment endpoint. */
export async function postEnrollment(networkUrl: string, signed: unknown, fetchFn: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const res = await fetchFn(`${networkUrl.replace(/\/$/, "")}/v1/enrollment/records`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(signed) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { code?: string; message?: string; details?: unknown } };
  if (!res.ok) throw new CliError(`${networkUrl} refused the record (HTTP ${res.status}): ${body.error?.code ?? ""} ${body.error?.message ?? ""}${body.error?.details ? " " + JSON.stringify(body.error.details) : ""}`.trim(), 1);
  return body;
}
