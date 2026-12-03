/**
 * HMP 2 Relay HTTP interface (docs/specification/HMP-2.md Section 8.1). Platform-neutral: the same routes run on
 * Cloudflare Workers and Node.js, for Relays and for Guardians that serve their copy.
 */

import { AppError, hmp2 } from "@humanity/core";
import { parseStrictJson, v2 } from "@humanity/protocol";
import { Hono, type Context } from "hono";

export interface RelayRouteDeps {
  relay: hmp2.RelayService;
  timestamps?: hmp2.TimestampService | null;
  /** False for a Guardian that serves its copy but accepts no submissions. */
  acceptSubmissions: boolean;
  /** Transient client identifier for rate limiting (never stored). */
  clientIdentifier: (c: Context) => string;
}

const MAX_EVENT_BODY = v2.V2_LIMITS.maxFilterListEventBytes + 4096;
const MAX_PROOF_BODY = 64 * 1024;

async function readJson(c: Context, max: number): Promise<unknown> {
  const length = Number(c.req.header("content-length") ?? "0");
  if (length > max) throw new AppError(413, "too_large", "Request body too large");
  const text = await c.req.text();
  if (text.length > max) throw new AppError(413, "too_large", "Request body too large");
  try {
    return parseStrictJson(text);
  } catch (error) {
    throw new AppError(400, "invalid_json", (error as Error).message);
  }
}

function intQuery(c: Context, name: string): number | undefined {
  const v = c.req.query(name);
  if (v === undefined || v === "") return undefined;
  if (!/^[0-9]{1,6}$/.test(v)) throw new AppError(400, "bad_parameter", `${name} must be a non-negative integer`);
  return Number(v);
}

function listQuery(c: Context): hmp2.ListQuery {
  const kind = c.req.query("kind");
  const kinds = c.req.query("kinds");
  const author = c.req.query("author");
  const after = c.req.query("after");
  const q: hmp2.ListQuery = { limit: intQuery(c, "limit"), segmentBits: intQuery(c, "segment_bits"), segment: intQuery(c, "segment") };
  if (kind) {
    if (!v2.EVENT_KINDS.includes(kind as v2.EventKind)) throw new AppError(400, "bad_parameter", "Unknown kind");
    q.kind = kind;
  }
  if (kinds) {
    const list = kinds.split(",");
    if (!list.every((k) => v2.EVENT_KINDS.includes(k as v2.EventKind))) throw new AppError(400, "bad_parameter", "Unknown kind");
    q.kinds = list;
  }
  if (author) q.author = author;
  const authorId = c.req.query("author_id");
  if (authorId) {
    if (!/^[0-9a-f]{64}$/.test(authorId)) throw new AppError(400, "bad_parameter", "author_id takes a 64-character hex key_id");
    q.authorId = authorId;
  }
  const mailbox = c.req.query("mailbox");
  if (mailbox) {
    const list = mailbox.split(",");
    if (list.length > v2.MESSAGING_LIMITS.maxMailboxesPerQuery || !list.every((m) => /^[0-9a-f]{64}$/.test(m))) throw new AppError(400, "bad_parameter", "mailbox takes up to 50 comma-separated 64-character hex mailboxes");
    q.mailboxes = list;
  }
  if (after !== undefined) {
    if (!/^[0-9]{1,15}$/.test(after)) throw new AppError(400, "bad_parameter", "Invalid cursor");
    q.after = after;
  }
  if (q.segmentBits !== undefined) {
    if (q.segmentBits > 16) throw new AppError(400, "bad_parameter", "segment_bits must be 0..16");
    if ((q.segment ?? 0) >= 2 ** q.segmentBits) throw new AppError(400, "bad_parameter", "segment out of range");
  }
  return q;
}

/** Adds the /v2 routes to an app. */
export function mountRelayRoutes(app: Hono, d: RelayRouteDeps): void {
  app.get("/v2/info", (c) => c.json({ ...d.relay.info(), accepts_submissions: d.acceptSubmissions }));
  app.get("/v2/stats", async (c) => c.json(await d.relay.store.stats()));
  app.post("/v2/events", async (c) => {
    if (!d.acceptSubmissions) throw new AppError(403, "submissions_closed", "This node serves its copy but does not accept events");
    const value = await readJson(c, MAX_EVENT_BODY);
    const r = await d.relay.submit(value, d.clientIdentifier(c));
    return c.json({ id: r.id, status: r.status === 202 ? "accepted" : "already_held" }, r.status);
  });
  app.get("/v2/events/:id", async (c) => {
    // Short: an event can be withheld later (retraction, filter list), so responses must not be cached for long.
    c.header("cache-control", "public, max-age=60");
    return c.json(await d.relay.event(c.req.param("id")));
  });
  app.get("/v2/events", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await d.relay.store.list(listQuery(c)));
  });
  app.get("/v2/ids", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await d.relay.store.ids(listQuery(c)));
  });
  app.get("/v2/timestamps", async (c) => c.json(d.timestamps ? await d.timestamps.list() : []));
  app.get("/v2/timestamps/:id", async (c) => {
    const id = c.req.param("id");
    if (!/^[0-9a-f]{64}$/.test(id)) throw new AppError(400, "bad_parameter", "Expected an identifier");
    if (!(await d.relay.store.has(id))) throw new AppError(404, "not_found", "This node does not hold that event");
    return c.json(d.timestamps ? await d.timestamps.proofs(id) : { status: null, proofs: [] });
  });
  app.post("/v2/timestamps", async (c) => {
    if (!d.timestamps) throw new AppError(404, "not_found", "This node does not collect timestamp proofs");
    return c.json(await d.timestamps.accept(await readJson(c, MAX_PROOF_BODY)), 202);
  });
}

/** A standalone HMP 2 node app: Relay routes, CORS for any origin, JSON errors. */
export function createRelayApp(d: RelayRouteDeps & { label?: string }): Hono {
  const app = new Hono();
  app.onError((err, c) => {
    if (err instanceof AppError) return c.json({ error: { code: err.code, message: err.message, details: err.details ?? null } }, err.status as 400);
    console.error(JSON.stringify({ level: "error", message: (err as Error).message?.slice(0, 500) }));
    return c.json({ error: { code: "internal_error", message: "Internal error" } }, 500);
  });
  app.use("*", async (c, next) => {
    c.header("access-control-allow-origin", "*");
    c.header("access-control-allow-headers", "content-type");
    c.header("access-control-allow-methods", "GET, POST, OPTIONS");
    if (c.req.method === "OPTIONS") return c.body(null, 204);
    await next();
    c.header("x-content-type-options", "nosniff");
    if (d.label) c.header("x-humanity-node", d.label);
    if (!c.res.headers.get("cache-control")) c.header("cache-control", c.req.method === "GET" ? "public, max-age=30" : "no-store");
  });
  mountRelayRoutes(app, d);
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Not found" } }, 404));
  return app;
}
