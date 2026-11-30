/**
 * Humanity on Cloudflare Workers (Specification Section 18).
 *
 * Cloudflare is the initial deployment environment, never a permanent dependency: every service here comes from
 * platform-independent packages, and the same archive and protocol run on the Node.js reference deployment.
 *
 * Bindings: DB (D1), ARCHIVE (R2), COORDINATOR (Durable Object), ASSETS (static web app), optional AI (Workers AI).
 * Secrets: PUBLISHER_SECRET_KEY, MODERATOR_SECRET_KEY, ABUSE_SECRET, TURNSTILE_SECRET, optional ANTHROPIC_API_KEY.
 */

import {
  AdminAuth,
  AnchoringService,
  DEFAULT_CALENDARS,
  EnrollmentService,
  EsploraHeaderSource,
  HttpWitnessClient,
  PublicationCoordinator,
  ReadService,
  ReviewService,
  SubmissionService,
  defaultSettings,
  hmp2,
  systemClock,
  validateConfig,
  type NodeConfig,
} from "@humanity/core";
import { D1Database, type D1Like } from "@humanity/database";
import type { ModerationClassifier } from "@humanity/moderation";
import { computeGenesisHash, keyPairFromSecret, type GenesisManifest, type GovernanceTransitionCertificate } from "@humanity/protocol";
import { DisabledBotCheck, TurnstileBotCheck, createApp, createRelayApp } from "@humanity/server";
import { R2Store, archiveKeys, jsonBytes, type R2BucketLike } from "@humanity/storage";
import genesisJson from "../genesis.json";

export interface Env {
  DB: D1Like;
  ARCHIVE: R2BucketLike;
  COORDINATOR: DurableObjectNamespace;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Workers AI binding, used by the default Llama Guard 3 classifier. */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  /** "workers-ai" (default when AI is bound) or "anthropic". */
  CLASSIFIER?: string;
  /** "legal_only" (Section 48) or "human_review". */
  MODERATION_MODE?: string;
  ENVIRONMENT: "development" | "test" | "staging" | "production";
  PINNED_GENESIS_HASH: string;
  WITNESS_URLS: string;
  /** "off" disables using the candidacy endpoints of authorized Witnesses (Section 49.3). On by default. */
  WITNESS_DISCOVERY?: string;
  ALLOWED_ORIGINS: string;
  /** Canonical hostname; requests to "www." + this host are permanently redirected to it. */
  CANONICAL_HOST?: string;
  SETTINGS_JSON?: string;
  ANCHORING_ENABLED?: string;
  ESPLORA_URL?: string;
  /** HMP 2 network served at /v2 (docs/specification/HMP-2.md Section 8). Unset: the /v2 relay is off. */
  HMP2_NETWORK?: string;
  /** "off" disables the legal-only content check of the /v2 relay. On by default; fails closed without a classifier. */
  HMP2_CONTENT_CHECK?: string;
  /** JSON overrides of the relay policy: { "min_difficulty": {...}, "default_min_difficulty", "daily_limit_per_client", "policy", "retention", "filter_lists": [...] }. */
  HMP2_POLICY_JSON?: string;
  CLASSIFIER_MODEL?: string;
  PUBLISHER_SECRET_KEY?: string;
  MODERATOR_SECRET_KEY?: string;
  ABUSE_SECRET: string;
  TURNSTILE_SECRET?: string;
  ANTHROPIC_API_KEY?: string;
}

const genesis = genesisJson as unknown as GenesisManifest;

function buildConfig(env: Env): NodeConfig {
  if (computeGenesisHash(genesis) !== env.PINNED_GENESIS_HASH) throw new Error("Bundled genesis manifest does not match PINNED_GENESIS_HASH");
  const base = defaultSettings(genesis.initial_epoch.moderation_policies[0]!, env.ABUSE_SECRET);
  const o = (env.SETTINGS_JSON ? JSON.parse(env.SETTINGS_JSON) : {}) as Partial<Record<"publication" | "abuse" | "moderation" | "retention", object>>;
  const config: NodeConfig = {
    environment: env.ENVIRONMENT,
    genesis,
    consentVersion: base.consentVersion,
    publication: { ...base.publication, ...o.publication },
    abuse: { ...base.abuse, ...o.abuse, abuseSecret: env.ABUSE_SECRET },
    moderation: { ...base.moderation, ...o.moderation, ...(env.MODERATION_MODE === "legal_only" || env.MODERATION_MODE === "human_review" ? { mode: env.MODERATION_MODE } : {}) },
    retention: { ...base.retention, ...o.retention },
  };
  const errors = validateConfig(config);
  if (errors.length) throw new Error(`Invalid configuration: ${errors.join("; ")}`);
  return config;
}

async function classifierFor(env: Env): Promise<ModerationClassifier | null> {
  if (env.CLASSIFIER !== "anthropic" && env.AI) {
    const { WorkersAiModerationClassifier } = await import("@humanity/moderation/workers-ai");
    const ai = env.AI;
    return new WorkersAiModerationClassifier({ run: (model, input) => ai.run(model, input), model: env.CLASSIFIER === "workers-ai" ? env.CLASSIFIER_MODEL : undefined });
  }
  if (!env.ANTHROPIC_API_KEY || !env.CLASSIFIER_MODEL) return null;
  const { AnthropicModerationClassifier } = await import("@humanity/moderation/anthropic");
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  return new AnthropicModerationClassifier({ model: env.CLASSIFIER_MODEL, client: new Anthropic({ apiKey: env.ANTHROPIC_API_KEY }) });
}

function services(env: Env) {
  const config = buildConfig(env);
  const db = new D1Database(env.DB);
  const store = new R2Store(env.ARCHIVE, "primary");
  const transitions = async (): Promise<GovernanceTransitionCertificate[]> =>
    (await db.all<{ certificate_json: string }>("SELECT certificate_json FROM governance_transitions ORDER BY to_epoch")).map((r) => JSON.parse(r.certificate_json));
  const isPaused = async () => (await db.first<{ value: string }>("SELECT value FROM operational_configuration WHERE key = 'publication_paused'"))?.value === "true";
  const enrollment = new EnrollmentService(db, config, systemClock, transitions);
  const coordinator = new PublicationCoordinator({
    db,
    config,
    clock: systemClock,
    publisher: env.PUBLISHER_SECRET_KEY ? keyPairFromSecret(env.PUBLISHER_SECRET_KEY) : null,
    witnesses: env.WITNESS_URLS.split(",").filter(Boolean).map((u, i) => ({ name: `witness-${i + 1}`, url: u.trim().replace(/\/$/, ""), client: new HttpWitnessClient(u.trim().replace(/\/$/, "")) })),
    discoverWitnesses: env.WITNESS_DISCOVERY === "off" ? undefined : () => enrollment.witnessEndpoints(),
    archiveStores: [store],
    transitions,
    isPaused,
  });
  const anchoring = new AnchoringService({
    db,
    store,
    clock: systemClock,
    networkId: genesis.network_id,
    calendars: DEFAULT_CALENDARS,
    fetchFn: env.ANCHORING_ENABLED === "true" ? (fetch as never) : null,
    headers: env.ESPLORA_URL ? new EsploraHeaderSource(env.ESPLORA_URL) : null,
    minConfirmations: 6,
  });
  return { config, db, store, transitions, coordinator, anchoring, isPaused, enrollment };
}

/** The HMP 2 relay of this deployment (HMP-2 Section 8), or null when HMP2_NETWORK is unset. */
async function hmp2Services(env: Env) {
  if (!env.HMP2_NETWORK) return null;
  const db = new D1Database(env.DB);
  const o = (env.HMP2_POLICY_JSON ? JSON.parse(env.HMP2_POLICY_JSON) : {}) as {
    min_difficulty?: Record<string, number>;
    default_min_difficulty?: number;
    daily_limit_per_client?: number;
    policy?: string;
    retention?: string;
    filter_lists?: string[];
  };
  const base = hmp2.defaultRelayPolicy(env.HMP2_NETWORK, env.ABUSE_SECRET);
  const contentCheck = env.HMP2_CONTENT_CHECK === "off" ? null : hmp2.legalOnlyContentCheck(await classifierFor(env));
  const policy: hmp2.RelayPolicy = {
    ...base,
    software: "humanity-worker/hmp2",
    minDifficulty: (o.min_difficulty as hmp2.RelayPolicy["minDifficulty"]) ?? base.minDifficulty,
    defaultMinDifficulty: o.default_min_difficulty ?? base.defaultMinDifficulty,
    dailyLimitPerClient: o.daily_limit_per_client ?? base.dailyLimitPerClient,
    policy:
      o.policy ??
      (contentCheck
        ? "Accepts valid HMP 2 events of this network. Memories are checked automatically under moderation policy 2.0: illegal content is refused, and personal or sensitive text is refused with the suggestion to keep it private. Nothing refused is stored. Refusal here does not affect validity elsewhere."
        : base.policy),
    retention: o.retention ?? base.retention,
    filterLists: o.filter_lists ?? [],
  };
  const relay = new hmp2.RelayService(db, policy, systemClock, contentCheck);
  const timestamps = new hmp2.TimestampService({
    db,
    network: env.HMP2_NETWORK,
    clock: systemClock,
    calendars: DEFAULT_CALENDARS,
    fetchFn: env.ANCHORING_ENABLED === "true" ? (fetch as never) : null,
    headers: env.ESPLORA_URL ? new EsploraHeaderSource(env.ESPLORA_URL) : null,
    minConfirmations: 6,
  });
  return { relay, timestamps };
}

/** Serializes publication: exactly one coordinator runs per network (Section 9.5). State lives in D1 and R2. */
export class PublicationCoordinatorDO {
  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {}

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/tick") return new Response("Not found", { status: 404 });
    const result = await this.state.blockConcurrencyWhile(async () => {
      const s = services(this.env);
      await s.store.putImmutable(archiveKeys.genesis(), jsonBytes(genesis));
      const steps = await s.coordinator.drain(20);
      await s.anchoring.prepare();
      await s.anchoring.submit();
      return steps;
    });
    return Response.json(result);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (env.CANONICAL_HOST && url.hostname === `www.${env.CANONICAL_HOST}`) {
      url.hostname = env.CANONICAL_HOST;
      url.protocol = "https:";
      return new Response(null, { status: 301, headers: { location: url.toString(), "cache-control": "public, max-age=86400" } });
    }
    if (url.pathname.startsWith("/v2/")) {
      const h = await hmp2Services(env);
      if (!h) return Response.json({ error: { code: "not_found", message: "This deployment does not run an HMP 2 relay" } }, { status: 404 });
      const app = createRelayApp({ relay: h.relay, timestamps: h.timestamps, acceptSubmissions: true, clientIdentifier: (c) => c.req.header("cf-connecting-ip") ?? "unknown" });
      return app.fetch(request, env, ctx);
    }
    if (!url.pathname.startsWith("/v1/")) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response("Not found", { status: 404 });
    }
    const s = services(env);
    const classifier = await classifierFor(env);
    const moderator = env.MODERATOR_SECRET_KEY ? keyPairFromSecret(env.MODERATOR_SECRET_KEY) : null;
    const submissions = new SubmissionService(s.db, s.config, systemClock, moderator, classifier);
    const app = createApp({
      config: s.config,
      db: s.db,
      store: s.store,
      submissions,
      review: new ReviewService(s.db, s.config, systemClock, submissions),
      read: new ReadService(s.db, s.store, s.config, s.transitions),
      adminAuth: new AdminAuth(s.db, systemClock),
      botCheck: env.TURNSTILE_SECRET ? new TurnstileBotCheck(env.TURNSTILE_SECRET) : new DisabledBotCheck(),
      transitions: s.transitions,
      coordinator: null, // publication runs only inside the Durable Object
      anchoring: s.anchoring,
      enrollment: s.enrollment,
      allowedOrigins: env.ALLOWED_ORIGINS.split(",").map((o) => o.trim()).filter(Boolean),
      clientIdentifier: (c) => c.req.header("cf-connecting-ip") ?? "unknown",
      publicationPaused: s.isPaused,
    });
    if (url.pathname === "/v1/admin/publication/tick" && request.method === "POST") {
      // Authenticate the signed request, then delegate to the serialized coordinator.
      try {
        await new AdminAuth(s.db, systemClock).authenticate(request.headers.get("authorization"), "POST", url.pathname, await request.clone().text(), "operator_admin");
      } catch (error) {
        const e = error as { status?: number; code?: string; message: string };
        return Response.json({ error: { code: e.code ?? "unauthenticated", message: e.message } }, { status: e.status ?? 401 });
      }
      return env.COORDINATOR.get(env.COORDINATOR.idFromName("publication")).fetch("https://coordinator/tick");
    }
    return app.fetch(request, env, ctx);
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const stub = env.COORDINATOR.get(env.COORDINATOR.idFromName("publication"));
    ctx.waitUntil(stub.fetch("https://coordinator/tick").then(() => undefined));
    const s = services(env);
    ctx.waitUntil(
      (async () => {
        await s.anchoring.refresh();
        const moderator = env.MODERATOR_SECRET_KEY ? keyPairFromSecret(env.MODERATOR_SECRET_KEY) : null;
        await new SubmissionService(s.db, s.config, systemClock, moderator, null).applyRetention();
        const h = await hmp2Services(env);
        if (h) {
          await h.timestamps.prepare();
          await h.timestamps.submit();
          await h.timestamps.refresh();
        }
      })(),
    );
  },
};
