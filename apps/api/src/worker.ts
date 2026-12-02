/**
 * Humanity on Cloudflare Workers: an HMP 2 relay at /v2 and the website (docs/operations/HMP2_NODE.md).
 *
 * Cloudflare is a convenient first host, never a dependency: the relay comes from platform-independent packages and
 * runs identically with `humanity node start`. Bindings: DB (D1), ASSETS (website), optional AI (Workers AI).
 */

import { DEFAULT_CALENDARS, EsploraHeaderSource, hmp2, systemClock } from "@humanity/core";
import { D1Database, type D1Like } from "@humanity/database";
import type { ModerationClassifier } from "@humanity/moderation";
import { createRelayApp } from "@humanity/server";

export interface Env {
  DB: D1Like;
  ASSETS?: { fetch(request: Request): Promise<Response> };
  /** Workers AI binding, used by the default Llama Guard 3 classifier. */
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  /** "workers-ai" (default when AI is bound) or "anthropic". */
  CLASSIFIER?: string;
  CLASSIFIER_MODEL?: string;
  ANTHROPIC_API_KEY?: string;
  ENVIRONMENT: "development" | "test" | "staging" | "production";
  /** Canonical hostname; requests to "www." + this host are permanently redirected to it. */
  CANONICAL_HOST?: string;
  /** HMP 2 network served at /v2. Unset or empty: the relay is off. */
  HMP2_NETWORK?: string;
  /** "off" disables the legal-only content check. On by default; fails closed without a classifier. */
  HMP2_CONTENT_CHECK?: string;
  /** JSON overrides of the relay policy: { "min_difficulty", "default_min_difficulty", "daily_limit_per_client", "policy", "retention", "filter_lists" }. */
  HMP2_POLICY_JSON?: string;
  ANCHORING_ENABLED?: string;
  ESPLORA_URL?: string;
  ABUSE_SECRET: string;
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

/** The relay of this deployment (HMP-2 Section 8), or null when HMP2_NETWORK is unset. */
async function relayServices(env: Env) {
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

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (env.CANONICAL_HOST && url.hostname === `www.${env.CANONICAL_HOST}`) {
      url.hostname = env.CANONICAL_HOST;
      url.protocol = "https:";
      return new Response(null, { status: 301, headers: { location: url.toString(), "cache-control": "public, max-age=86400" } });
    }
    if (url.pathname.startsWith("/v2/")) {
      const s = await relayServices(env);
      if (!s) return Response.json({ error: { code: "not_found", message: "This deployment does not run an HMP 2 relay" } }, { status: 404 });
      const app = createRelayApp({ relay: s.relay, timestamps: s.timestamps, acceptSubmissions: true, clientIdentifier: (c) => c.req.header("cf-connecting-ip") ?? "unknown" });
      return app.fetch(request, env, ctx);
    }
    if (url.pathname.startsWith("/v1/")) {
      return Response.json(
        { error: { code: "gone", message: "HMP 1 was retired on 2026-11-30 and replaced by HMP 2 (docs/hips/hip-0001-permissionless-memory-protocol.md). Use /v2." } },
        { status: 410 },
      );
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response("Not found", { status: 404 });
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const s = await relayServices(env);
    if (!s) return;
    ctx.waitUntil(
      (async () => {
        await s.timestamps.prepare();
        await s.timestamps.submit();
        await s.timestamps.refresh();
        await env.DB.prepare("DELETE FROM rate_limits WHERE expires_at < ?").bind(new Date().toISOString()).run();
        // Expired messages and key packages are forgotten within the hour, even when nothing new arrives (HMP-2 Section 3.7).
        await s.relay.store.purgeExpired();
      })(),
    );
  },
};
