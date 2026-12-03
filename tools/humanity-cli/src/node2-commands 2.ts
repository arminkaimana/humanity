/** Command-line handlers for HMP 2 (memory, event, node, archive). */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hmp2 } from "@humanity/core";
import { v2 } from "@humanity/protocol";
import { CliError, readKeyFile } from "./files.js";
import {
  WITHDRAWAL_WINDOW_HOURS,
  createMemory,
  exportNode,
  importIntoNode,
  initNode,
  openNode,
  pendingFor,
  publishEvent,
  readEventFile,
  readTree,
  saveKey,
  savePending,
  startNode,
} from "./node2.js";

type Flags = Record<string, string | boolean>;

const str = (f: Flags, k: string, fallback?: string): string => {
  const v = f[k];
  if (typeof v === "string") return v;
  if (fallback !== undefined) return fallback;
  throw new CliError(`Missing required option --${k}`);
};
const opt = (f: Flags, k: string): string | null => (typeof f[k] === "string" ? (f[k] as string) : null);
const num = (f: Flags, k: string, fallback: number): number => {
  const v = f[k];
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new CliError(`--${k} must be an integer`);
  return n;
};
const list = (f: Flags, k: string): string[] => (typeof f[k] === "string" ? (f[k] as string).split(",").map((x) => x.trim()).filter(Boolean) : []);
const out = (v: unknown) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));
const err = (v: unknown) => console.error(typeof v === "string" ? v : JSON.stringify(v, null, 2));

export async function runHmp2Command(cmd: string, sub: string | undefined, flags: Flags, _positional: string[]): Promise<number> {
  if (cmd === "memory" && sub === "create") {
    const content = typeof flags["content-file"] === "string" ? readFileSync(flags["content-file"], "utf8") : str(flags, "content");
    const recipientType = str(flags, "recipient", "next_generation") as "next_generation" | "future_year" | "all_future_generations";
    const name = opt(flags, "name");
    const identity = (opt(flags, "identity") ?? (name ? "pseudonym" : "anonymous")) as "anonymous" | "pseudonym" | "self_declared_name";
    const keyPath = opt(flags, "key");
    const { pending, key, freshKey } = createMemory({
      network: str(flags, "network"),
      content,
      language: str(flags, "language", "en"),
      category: str(flags, "category", "other"),
      identityType: identity,
      displayName: name,
      authorship: str(flags, "authorship", "human") as "human",
      recipient: { type: recipientType, year: recipientType === "future_year" ? num(flags, "year", 0) : null },
      country: opt(flags, "country"),
      region: opt(flags, "region"),
      note: opt(flags, "note"),
      difficulty: num(flags, "difficulty", v2.RECOMMENDED_MEMORY_DIFFICULTY),
      prev: opt(flags, "prev"),
      holdHours: num(flags, "hold-hours", WITHDRAWAL_WINDOW_HOURS),
      key: keyPath ? readKeyFile(keyPath) : null,
    });
    savePending(str(flags, "out"), pending);
    const saveKeyPath = opt(flags, "save-key");
    if (freshKey && saveKeyPath) saveKey(saveKeyPath, key, "HMP 2 author key");
    err(pending.notice);
    err(
      freshKey
        ? saveKeyPath
          ? `A new author key was created and saved to ${saveKeyPath}. Keep it to retract or link later.`
          : "A new author key was created for this memory and not kept: nobody, including you, can sign as this author again or retract it."
        : `Signed with the key in ${keyPath}. Memories signed with this key can be linked to each other.`,
    );
    out({ id: pending.id, hold_until: pending.hold_until, out: str(flags, "out"), event: pending.signed.event });
    return 0;
  }

  if (cmd === "event") {
    if (sub === "publish") {
      const r = await publishEvent(str(flags, "file"), list(flags, "relay"), { now: flags.now === true });
      out(r);
      return r.results.length > 0 && r.results.every((x) => x.status === 200 || x.status === 202) ? 0 : 1;
    }
    if (sub === "verify") {
      const { signed } = readEventFile(str(flags, "file"));
      const r = v2.verifySignedEvent(signed, opt(flags, "network") ?? undefined);
      out(r.ok ? { valid: true, id: r.id, kind: r.event.kind, created_at: r.event.created_at, note: "created_at is the author's claim, not a proof of time" } : { valid: false, id: r.id, issues: r.issues });
      return r.ok ? 0 : 1;
    }
    if (sub === "retract") {
      const key = readKeyFile(str(flags, "key"));
      const { id, signed } = v2.createEvent(
        { network: str(flags, "network"), kind: "retraction", body: { target: str(flags, "target"), reason: str(flags, "reason", "author_withdrawal") as "author_withdrawal", note: opt(flags, "note") }, difficulty: num(flags, "difficulty", 8) },
        key.secretKey,
        key.publicKey,
      );
      const r = v2.verifySignedEvent(signed);
      if (!r.ok) throw new CliError(`Invalid retraction: ${r.issues.map((i) => i.message).join("; ")}`);
      savePending(str(flags, "out"), pendingFor(signed as v2.SignedEvent, id));
      out({ id, out: str(flags, "out"), note: "A retraction asks holders to stop serving the memory; it cannot force them." });
      return 0;
    }
    if (sub === "rotate") {
      const oldKey = readKeyFile(str(flags, "key"));
      const newKey = readKeyFile(str(flags, "new-key"));
      const since = opt(flags, "compromised-since");
      const { id, signed } = v2.createEvent(
        {
          network: str(flags, "network"),
          kind: "key_rotation",
          body: { new_key: newKey.publicKey, reason: since ? "compromise" : "rotation", compromised_since: since, new_key_sig: v2.signKeyLink(newKey.secretKey, oldKey.publicKey) },
          difficulty: num(flags, "difficulty", 8),
        },
        oldKey.secretKey,
        oldKey.publicKey,
      );
      const r = v2.verifySignedEvent(signed);
      if (!r.ok) throw new CliError(`Invalid rotation: ${r.issues.map((i) => i.message).join("; ")}`);
      savePending(str(flags, "out"), pendingFor(signed as v2.SignedEvent, id));
      out({ id, out: str(flags, "out") });
      return 0;
    }
  }

  if (cmd === "archive" && sub === "verify") {
    const report = v2.verifyArchiveV2(readTree(resolve(str(flags, "dir"))));
    out(report);
    return report.ok ? 0 : 1;
  }

  if (cmd === "node") {
    if (sub === "init") {
      const mode = str(flags, "mode", "guardian");
      if (mode !== "relay" && mode !== "guardian") throw new CliError("--mode must be relay or guardian");
      const r = initNode({
        dir: str(flags, "dir"),
        network: str(flags, "network"),
        mode,
        peers: list(flags, "peers"),
        segments: opt(flags, "segments") ?? undefined,
        quotaMb: flags["quota-mb"] === undefined ? null : num(flags, "quota-mb", 0),
        port: flags.port === undefined ? undefined : num(flags, "port", 0),
        host: opt(flags, "host") ?? undefined,
        label: opt(flags, "label"),
        minDifficulty: flags["min-difficulty"] === undefined ? undefined : num(flags, "min-difficulty", 16),
        timestamps: flags.timestamps === true,
      });
      out({ config: r.config, node_key_id: r.key.keyId, next: `humanity node start --config ${r.config}` });
      return 0;
    }
    const config = resolve(str(flags, "config"));
    if (sub === "start") {
      const node = await startNode(config, { port: flags.port === undefined ? undefined : num(flags, "port", 0) });
      const stop = async () => {
        await node.stop();
        process.exit(0);
      };
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
      return await new Promise<number>(() => undefined);
    }
    if (sub === "export") {
      const report = await exportNode(config, str(flags, "out"));
      out({ out: str(flags, "out"), ok: report.ok, counts: report.counts, errors: report.errors, incomplete_manifests: report.incomplete_manifests });
      return report.ok ? 0 : 1;
    }
    if (sub === "import") {
      const r = await importIntoNode(config, str(flags, "dir"));
      out(r);
      return r.rejected.length === 0 ? 0 : 1;
    }
    const s = await openNode(config);
    try {
      if (sub === "sync") {
        const r = await s.guardian.syncOnce();
        out(r);
        return r.ok ? 0 : 1;
      }
      if (sub === "status") {
        out({ network: s.config.network, mode: s.config.mode, node_key_id: s.key.keyId, scope: s.config.scope, quota_mb: s.config.quota_mb, peers: s.config.peers, stats: await s.relay.store.stats(), timestamps: await s.timestamps.list() });
        return 0;
      }
      if (sub === "timestamp") {
        const prepared = await s.timestamps.prepare();
        out({ prepared, submitted: await s.timestamps.submit(), refreshed: await s.timestamps.refresh(), note: s.config.timestamps.enabled ? undefined : "Calendar submission is off; set timestamps.enabled in node.json" });
        return 0;
      }
      if (sub === "manifest") {
        const made = await s.guardian.publishManifests(s.key, opt(flags, "label") ?? s.config.label);
        const results = [];
        for (const url of list(flags, "submit-to")) {
          const client = new hmp2.HttpRelayClient(url);
          for (const m of made) results.push({ relay: client.name, id: m.id, ...(await client.submit(m.signed)) });
        }
        out({ manifests: made.map((m) => ({ id: m.id, count: m.count })), submitted: results });
        return 0;
      }
      if (sub === "announce") {
        const roles = (list(flags, "roles").length ? list(flags, "roles") : [s.config.mode === "relay" ? "relay" : "guardian"]).sort() as ("guardian" | "relay" | "witness")[];
        const endpoint = opt(flags, "endpoint");
        const body: v2.PeerHintBody = {
          roles,
          endpoints: endpoint ? [endpoint.replace(/\/$/, "")] : [],
          segments: s.config.scope.segment_bits > 0 ? { segment_bits: s.config.scope.segment_bits, segments: s.config.scope.segments } : null,
          label: opt(flags, "label") ?? s.config.label,
          region: opt(flags, "region"),
          status: flags.withdraw === true ? "withdrawn" : "active",
        };
        const { id, signed } = v2.createEvent({ network: s.config.network, kind: "peer_hint", body, difficulty: num(flags, "difficulty", 8) }, s.key.secretKey, s.key.publicKey);
        const r = v2.verifySignedEvent(signed);
        if (!r.ok) throw new CliError(`Invalid peer hint: ${r.issues.map((i) => `${i.path} ${i.message}`).join("; ")}`);
        await s.relay.store.put(signed as v2.SignedEvent, id);
        const results = [];
        for (const url of list(flags, "to")) results.push({ relay: url, ...(await new hmp2.HttpRelayClient(url).submit(signed)) });
        out({ id, peer_hint: body, submitted: results });
        return results.every((x) => x.status === 200 || x.status === 202) ? 0 : 1;
      }
    } finally {
      s.close();
    }
  }
  throw new CliError(`Unknown command: ${cmd} ${sub ?? ""}. Run "humanity help".`);
}

