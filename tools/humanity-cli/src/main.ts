/**
 * humanity — command-line tool for the Humanity Memory Protocol.
 *
 * Exit codes: 0 success / valid; 1 verification failed or test failed; 2 usage or input error.
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AdminAuth, GuardianNode, StorePeerSource, listBlocks, readBlock, rebuildIndex, systemClock, verifyStoredArchive } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import {
  PROTOCOL,
  computeGenesisHash,
  computeTransitionHash,
  generateAuthorKey,
  deriveLineageTag,
  familySecretToHex,
  familySecretToWords,
  newFamilySecret,
  parseFamilyKey,
  isTombstone,
  openSealedWithFamilySecret,
  replayGovernance,
  acceptTransition,
  verifyAuthorAttestation,
  verifyMessageCertificate,
  verifyEnrollment,
  type BlockEntry,
  type GenesisManifest,
  type GovernanceTransition,
  type GovernanceTransitionCertificate,
  type MessageCertificate,
} from "./protocol-bridge.js";
import { FilesystemStore } from "@humanity/storage/fs";
import { getJson } from "@humanity/storage";
import { exportArchive, writeTar } from "./export.js";
import { CliError, readJsonFile, readKeyFile, resolveFrom, writeJsonFile, writeKeyFile, type GuardianNodeConfig, type PublisherNodeConfig, type WitnessNodeConfig } from "./files.js";
import { runLocalGenesisTest, saveReport } from "./genesis-test.js";
import { addSignature, buildCollection, buildContextRelease, recordDeposit, verifyDepositCopy, verifyRecordFile } from "./records.js";
import { createDevnet, createGenesis, type GenesisInput } from "./network.js";
import { importTransitions, postEnrollment, runGuardian, startPublisherNode, startWitnessNode } from "./runtime.js";
import { announceGuardian, checkWitness, joinGuardian, joinWitness, planWitnessSet, resignEnrollment } from "./join.js";

type Flags = Record<string, string | boolean>;

function parse(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const flags: Flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a.startsWith("--")) {
      const [k, v] = a.slice(2).split("=", 2) as [string, string | undefined];
      if (v !== undefined) flags[k] = v;
      else if (argv[i + 1] !== undefined && !argv[i + 1]!.startsWith("--")) flags[k] = argv[++i]!;
      else flags[k] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

const str = (f: Flags, k: string, fallback?: string): string => {
  const v = f[k];
  if (typeof v === "string") return v;
  if (fallback !== undefined) return fallback;
  throw new CliError(`Missing required option --${k}`);
};
const num = (f: Flags, k: string, fallback: number): number => {
  const v = f[k];
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isInteger(n)) throw new CliError(`--${k} must be an integer`);
  return n;
};

function repoRoot(): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "PROTOCOL.md")) && existsSync(join(dir, "pnpm-workspace.yaml"))) return dir;
    dir = dirname(dir);
  }
  return null;
}

const out = (v: unknown) => console.log(typeof v === "string" ? v : JSON.stringify(v, null, 2));

const HELP = `humanity — Humanity Memory Protocol tool

HMP 2 (docs/specification/HMP-2.md): no accounts, no permission
  memory create --network NAME --out FILE (--content TEXT | --content-file FILE) [--key FILE | --save-key FILE]
       [--language en --category other --name NAME --identity pseudonym|self_declared_name
        --recipient next_generation|future_year|all_future_generations --year YYYY --country CC --region TEXT
        --note TEXT --authorship human|ai_assisted|undisclosed --difficulty 16 --prev ID --hold-hours 24]
                                                  Write and sign a memory; it stays on this device for the window
  event publish --file FILE --relay URL[,URL] [--now]   Send a held event to relays (after the window)
  event verify --file FILE [--network NAME]       Verify a signed event offline
  event retract --key FILE --network NAME --target ID --out FILE [--reason author_withdrawal --note TEXT]
  event rotate --key OLD --new-key NEW --network NAME --out FILE [--compromised-since TIME]
  node init --dir DIR --network NAME --mode relay|guardian [--peers URL,URL --segments BITS:SEG,SEG
       --quota-mb N --port P --host H --label TEXT --min-difficulty N --timestamps]
                                                  Prepare an HMP 2 Relay or Guardian
  node start --config node.json                   Run it (serve, sync from peers, timestamps, manifests)
  node sync --config node.json                    Copy new events from peers once
  node status --config node.json                  Counts, scope and timestamp commitments
  node manifest --config node.json [--label TEXT --submit-to URL]   Sign manifests of the copy
  node announce --config node.json --to URL[,URL] [--endpoint https://HOST --roles relay,guardian --label T --region T --withdraw]
  node export --config node.json --out DIR        Write an HMP 2 archive and verify it
  node import --config node.json --dir DIR        Add the valid events of an archive
  node timestamp --config node.json               Commit to new events and submit/upgrade proofs
  archive verify --dir DIR                        Verify an HMP 2 archive directory offline

Joining a network (docs/participants/README.md)
  join witness --network URL --genesis-hash HEX --dir DIR --endpoint https://HOST
       --jurisdiction CC --provider NAME --organization-type TYPE --conflicts TEXT
       [--name NAME --contact TEXT --fingerprint-urls URL,URL --key FILE --port 8811 --docker --submit]
                                                  Prepare a Witness node and a signed candidacy
  join guardian --network URL --genesis-hash HEX --dir DIR [--kind full|mirror|offline
       --endpoint https://HOST --label TEXT --region TEXT --port 8850 --docker --announce]
                                                  Prepare a Guardian node (private unless --announce)
  witness check --config witness.json --endpoint URL   Check a Witness from outside
  guardian announce --config guardian.json --network URL [--kind --endpoint URL --label T --region T]
                                                  List a private Guardian publicly and enable receipts
  guardian report --config guardian.json --network URL  Send a signed availability receipt now
  enrollment submit --network URL --file RECORD.json   Send a candidacy, announcement or receipt
  enrollment verify --file RECORD.json [--network ID]  Verify an enrollment record offline
  enrollment resign --file RECORD.json --key FILE [--withdraw --endpoint URL --fingerprint-urls URL,URL]
  enrollment list --network URL [--guardians]     List published candidacies (or Guardians)

Keys and networks
  key generate --out FILE [--label TEXT]          Create an Ed25519 key file (mode 0600)
  key show-public --key FILE                      Print public key and key id
  genesis create --input FILE --out FILE          Create a genesis manifest from public keys
  genesis hash --file FILE                        Print a genesis hash
  devnet create --dir DIR [--witnesses 4 --quorum 3 --base-port 8800 --window-hours 0 --docker --policy-version 1.0]

Nodes (Cloudflare-independent reference deployment)
  serve --config publisher.json                   Run a publisher node (API, coordinator, anchoring)
  witness start --config witness.json             Run a Witness node
  witness status --config witness.json            Show a Witness's head and seals
  guardian start --config guardian.json           Run a Guardian (sync, verify, serve a mirror)
  sync --config guardian.json                     Sync a Guardian once
  peers export --network ID --urls URL,URL --out FILE   Write a peer manifest (discovery hints)
  admin add-user --config publisher.json --key FILE --role reviewer|operator_admin

Verification (no network access needed)
  verify-archive --dir DIR --genesis-hash HEX     Verify an archive directory
  verify-message --file CERT.json --genesis-hash HEX
  verify-timestamp --file proof.ots               Show OpenTimestamps attestations
  status --dir DIR --genesis-hash HEX             Summarize a local archive

Archives
  export --dir ARCHIVE --out DIR [--tar FILE]     Build a long-term offline package
  import --from DIR --dir ARCHIVE --genesis-hash HEX   Import and verify into a local archive
  rebuild-index --config publisher.json           Rebuild the search index from the archive
  repair --dir ARCHIVE --from DIR --genesis-hash HEX   Fill missing blocks from another verified copy

Governance
  governance propose-transition --genesis FILE --transitions FILE --out FILE --new-config FILE --last-height N --last-hash HEX --reason TEXT
  governance sign-transition --witness-config FILE --transition FILE --out FILE
  governance accept-transition --key FILE --transition FILE --out FILE
  governance assemble --transition FILE --signatures FILE... --out FILE
  governance verify-transition --genesis FILE --transitions FILE
  governance import --config FILE --certificate FILE
  governance plan-witnesses --network URL --genesis-hash HEX --add CANDIDACY|KEYID,... [--remove KEYID,... --quorum N] --out FILE
  admin request --network URL --key FILE --method POST --path /v1/admin/... [--body FILE]   Signed administrative request

Families and authors
  lineage new-key                                 Create a family key (printed once)
  lineage tag --network ID --key "words or hex"   Derive the lineage tag offline
  lineage find --network ID --key K --dir ARCHIVE  List a family's messages and open sealed ones
  author new-key --out FILE                       Create an author key file
  author verify --public-key KEY --message-id HEX --signature SIG

Curation and deposits
  context release --dir DIR --network ID --release 2027.1 --out FILE   Hash an Era Context release
  context sign --file FILE --key FILE             Add an authorized editor's signature
  context verify --file FILE --authorized-keys KEYS.json [--dir DIR]
  collection create --network ID --id ID --title T --ids FILE --key CURATOR.key.json --out FILE
  collection verify --file FILE --authorized-keys KEYS.json
  deposit record --registry FILE --institution NAME --snapshot-hash HEX --identifier ID
  deposit verify --dir RETRIEVED_COPY --snapshot-hash HEX
  partner authorize --key APPROVER.key.json --partner-key FILE --network ID --name NAME --valid-until TS --out FILE

Genesis Test
  genesis-test run --dir DIR [--base-port 18800]  Full local simulation (stages A–H) with a report
  genesis-test verify --dir ARCHIVE --genesis-hash HEX
  genesis-test report --file REPORT.json

Exit codes: 0 valid, 1 verification failure, 2 usage or input error.`;

async function main(argv: string[]): Promise<number> {
  const { positional, flags } = parse(argv);
  const [cmd, sub] = positional;
  switch (cmd) {
    case "memory":
    case "event":
    case "node":
    case "archive": {
      const { runHmp2Command } = await import("./node2-commands.js");
      return runHmp2Command(cmd, sub, flags, positional);
    }

    case undefined:
    case "help":
    case "--help":
      out(HELP);
      return 0;

    case "key": {
      if (sub === "generate") {
        const k = writeKeyFile(str(flags, "out"), str(flags, "label", "humanity key"));
        out({ key_id: k.keyId, public_key: k.publicKey, file: str(flags, "out") });
        return 0;
      }
      if (sub === "show-public") {
        const k = readKeyFile(str(flags, "key"));
        out({ key_id: k.keyId, public_key: k.publicKey });
        return 0;
      }
      break;
    }

    case "genesis": {
      if (sub === "create") {
        const inputPath = resolve(str(flags, "input"));
        const input = readJsonFile<GenesisInput>(inputPath);
        if (input.protocol_specification_file) input.protocol_specification_file = resolveFrom(inputPath, input.protocol_specification_file);
        const g = createGenesis(input);
        writeJsonFile(str(flags, "out"), g);
        out({ genesis_hash: computeGenesisHash(g), file: str(flags, "out"), next: "Publish this hash through several independent channels before use." });
        return 0;
      }
      if (sub === "hash") {
        out(computeGenesisHash(readJsonFile<GenesisManifest>(str(flags, "file"))));
        return 0;
      }
      break;
    }

    case "devnet": {
      if (sub === "create") {
        const n = createDevnet({
          dir: resolve(str(flags, "dir")),
          networkId: str(flags, "network", "humanity-devnet"),
          witnesses: num(flags, "witnesses", 4),
          quorum: num(flags, "quorum", 3),
          basePort: num(flags, "base-port", 8800),
          repoRoot: repoRoot(),
          withdrawalWindowHours: num(flags, "window-hours", 0),
          blockIntervalMinutes: num(flags, "interval-minutes", 0),
          docker: flags.docker === true,
          policyVersion: flags["policy-version"] === undefined ? undefined : str(flags, "policy-version"),
        });
        out({ dir: n.dir, genesis_hash: n.genesisHash, publisher: n.publisherConfig, witnesses: n.witnessConfigs, guardian: n.guardianConfig, readme: join(n.dir, "README.txt") });
        return 0;
      }
      break;
    }

    case "serve":
      await startPublisherNode(resolve(str(flags, "config")));
      return new Promise(() => undefined);

    case "witness": {
      if (sub === "start") {
        await startWitnessNode(resolve(str(flags, "config")));
        return new Promise(() => undefined);
      }
      if (sub === "check") {
        const r = await checkWitness(resolve(str(flags, "config")), str(flags, "endpoint"));
        out(r);
        return r.ok ? 0 : 1;
      }
      if (sub === "status") {
        const path = resolve(str(flags, "config"));
        const c = readJsonFile<WitnessNodeConfig>(path);
        const db = new SqliteDatabase(join(resolveFrom(path, c.data_dir), "humanity.sqlite"));
        const head = await db.first("SELECT height, block_hash, state FROM witness_blocks ORDER BY height DESC LIMIT 1");
        const seals = await db.all("SELECT epoch, last_height, last_block_hash, sealed_at FROM witness_seals");
        const evidence = await db.first<{ n: number }>("SELECT COUNT(*) AS n FROM witness_equivocation_evidence");
        out({ head, seals, equivocation_evidence: evidence?.n ?? 0 });
        db.close();
        return 0;
      }
      break;
    }

    case "guardian":
      if (sub === "start") {
        await runGuardian(resolve(str(flags, "config")));
        return new Promise(() => undefined);
      }
      if (sub === "announce") {
        out(
          await announceGuardian({
            config: str(flags, "config"),
            network: str(flags, "network"),
            kind: typeof flags.kind === "string" ? flags.kind : undefined,
            endpoint: typeof flags.endpoint === "string" ? flags.endpoint : null,
            label: typeof flags.label === "string" ? flags.label : null,
            region: typeof flags.region === "string" ? flags.region : null,
          }),
        );
        return 0;
      }
      if (sub === "report") {
        const path = resolve(str(flags, "config"));
        const c = readJsonFile<GuardianNodeConfig>(path);
        if (!c.guardian_key_file) throw new CliError("This Guardian has no key (guardian_key_file). Private Guardians do not send receipts.");
        const store = new FilesystemStore(join(resolveFrom(path, c.data_dir), "archive"));
        const genesis = await getJson<GenesisManifest>(store, "genesis/genesis.json");
        if (!genesis) throw new CliError("The Guardian has not synced yet. Run `humanity sync --config ...` first.");
        const receipt = await new GuardianNode(store, c.pinned_genesis_hash, readKeyFile(resolveFrom(path, c.guardian_key_file))).availabilityReceipt(genesis.network_id, new Date());
        const result = await postEnrollment(str(flags, "network"), receipt);
        out({ receipt: receipt.record, result });
        return result.consistent === false ? 1 : 0;
      }
      break;

    case "join": {
      const csv = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string).split(",").map((x) => x.trim()).filter(Boolean) : []);
      const opt = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : null);
      const common = {
        network: opt("network") ?? undefined,
        genesisFile: opt("genesis-file") ?? undefined,
        transitionsFile: opt("transitions-file") ?? undefined,
        genesisHash: str(flags, "genesis-hash"),
        dir: str(flags, "dir"),
        docker: flags.docker === true,
      };
      if (sub === "witness") {
        out(
          await joinWitness({
            ...common,
            endpoint: str(flags, "endpoint"),
            jurisdiction: str(flags, "jurisdiction"),
            provider: str(flags, "provider"),
            organizationType: str(flags, "organization-type"),
            name: opt("name"),
            contact: opt("contact"),
            conflicts: str(flags, "conflicts"),
            fingerprintUrls: csv("fingerprint-urls"),
            keyFile: opt("key") ?? undefined,
            port: num(flags, "port", 8811),
            submit: flags.submit === true,
          }),
        );
        return 0;
      }
      if (sub === "guardian") {
        out(
          await joinGuardian({
            ...common,
            kind: str(flags, "kind", "full"),
            endpoint: opt("endpoint"),
            label: opt("label"),
            region: opt("region"),
            port: num(flags, "port", 8850),
            announce: flags.announce === true,
          }),
        );
        return 0;
      }
      break;
    }

    case "enrollment": {
      if (sub === "submit") {
        out(await postEnrollment(str(flags, "network"), readJsonFile(str(flags, "file"))));
        return 0;
      }
      if (sub === "verify") {
        const r = verifyEnrollment(readJsonFile(str(flags, "file")), typeof flags.network === "string" ? flags.network : undefined);
        out(r.ok ? { ok: true, type: r.record.type, key_id: r.key_id, network_id: r.record.network_id, note: "A valid signature proves possession of the key, not identity, independence or authority." } : r);
        return r.ok ? 0 : 1;
      }
      if (sub === "resign") {
        const r = resignEnrollment(resolve(str(flags, "file")), resolve(str(flags, "key")), {
          withdraw: flags.withdraw === true,
          endpoint: typeof flags.endpoint === "string" ? flags.endpoint : undefined,
          fingerprintUrls: typeof flags["fingerprint-urls"] === "string" ? flags["fingerprint-urls"].split(",").map((x) => x.trim()).filter(Boolean) : undefined,
          contact: typeof flags.contact === "string" ? flags.contact : undefined,
          label: typeof flags.label === "string" ? flags.label : undefined,
          region: typeof flags.region === "string" ? flags.region : undefined,
        });
        out({ file: str(flags, "file"), record: r.record, next: "Send it with `humanity enrollment submit`." });
        return 0;
      }
      if (sub === "list") {
        const base = str(flags, "network").replace(/\/$/, "");
        const res = await fetch(`${base}${flags.guardians === true ? "/v1/enrollment/guardians" : "/v1/enrollment/witness-candidacies"}`);
        if (!res.ok) throw new CliError(`${base} answered HTTP ${res.status}`, 1);
        out(await res.json());
        return 0;
      }
      break;
    }

    case "peers": {
      if (sub === "export") {
        const urls = (typeof flags.urls === "string" ? flags.urls.split(",") : []).map((u) => ({ url: u.trim(), label: null }));
        writeJsonFile(str(flags, "out"), { type: "peer_manifest", network_id: str(flags, "network"), created_at: new Date().toISOString(), note: "Discovery hints only. Every object must still be verified against an independently pinned genesis hash.", peers: urls });
        out({ peers: urls.length, out: str(flags, "out") });
        return 0;
      }
      break;
    }

    case "sync": {
      const r = await runGuardian(resolve(str(flags, "config")), { once: true, quiet: true });
      out(r.report);
      return r.report.ok ? 0 : 1;
    }

    case "admin": {
      if (sub === "request") {
        const { signAdminRequest } = await import("@humanity/sdk");
        const { randomBytes, toHex } = await import("@humanity/protocol");
        const k = readKeyFile(str(flags, "key"));
        const method = str(flags, "method", "GET").toUpperCase();
        const path = str(flags, "path");
        const body = typeof flags.body === "string" ? readFileSync(flags.body, "utf8") : "";
        const header = signAdminRequest(k.secretKey, k.publicKey, method, path.split("?")[0]!, body, Math.floor(Date.now() / 1000), toHex(randomBytes(16)));
        const res = await fetch(`${str(flags, "network").replace(/\/$/, "")}${path}`, { method, body: body || undefined, headers: { authorization: header, "content-type": "application/json" } });
        const text = await res.text();
        out({ status: res.status, body: (() => { try { return JSON.parse(text); } catch { return text; } })() });
        return res.ok ? 0 : 1;
      }
      if (sub === "add-user") {
        const path = resolve(str(flags, "config"));
        const c = readJsonFile<PublisherNodeConfig>(path);
        const db = new SqliteDatabase(join(resolveFrom(path, c.data_dir), "humanity.sqlite"));
        await migrate(db, initialMigrations);
        const k = readKeyFile(str(flags, "key"));
        const role = str(flags, "role", "reviewer");
        if (role !== "reviewer" && role !== "operator_admin") throw new CliError("--role must be reviewer or operator_admin");
        await new AdminAuth(db, systemClock).addUser(k.publicKey, str(flags, "label", role), role);
        db.close();
        out({ added: k.keyId, role });
        return 0;
      }
      break;
    }

    case "verify":
    case "verify-archive":
    case "status": {
      const store = new FilesystemStore(resolve(str(flags, "dir")));
      const genesis = await getJson<GenesisManifest>(store, "genesis/genesis.json");
      if (!genesis) throw new CliError("No genesis/genesis.json in the archive");
      const pinned = str(flags, "genesis-hash");
      if (computeGenesisHash(genesis) !== pinned) {
        out({ ok: false, error: "Genesis manifest does not match the pinned hash" });
        return 1;
      }
      const r = await verifyStoredArchive(store, genesis);
      out(cmd === "status" ? { ok: r.ok, network_id: genesis.network_id, head_height: r.head_height, head_hash: r.head_hash, messages: r.messages, tombstones: r.tombstones, conflicts: r.conflicts, missing: r.missing } : r);
      return r.ok ? 0 : 1;
    }

    case "verify-block": {
      const store = new FilesystemStore(resolve(str(flags, "dir")));
      const genesis = await getJson<GenesisManifest>(store, "genesis/genesis.json");
      if (!genesis || computeGenesisHash(genesis) !== str(flags, "genesis-hash")) throw new CliError("Genesis missing or does not match", 1);
      const r = await verifyStoredArchive(store, genesis);
      const h = num(flags, "height", 0);
      const issues = r.issues.filter((i) => i.height === h);
      out({ height: h, ok: issues.length === 0 && h <= r.head_height, issues });
      return issues.length === 0 && h <= r.head_height ? 0 : 1;
    }

    case "verify-message": {
      const raw = readJsonFile<{ certificate?: MessageCertificate } & MessageCertificate>(str(flags, "file"));
      const cert = raw.certificate ?? raw;
      const r = verifyMessageCertificate(cert, str(flags, "genesis-hash"));
      out(r);
      return r.ok ? 0 : 1;
    }

    case "verify-timestamp": {
      const { parseOtsFile, collectAttestations } = await import("@humanity/core");
      const f = parseOtsFile(new Uint8Array(readFileSync(str(flags, "file"))));
      const atts = collectAttestations(f.timestamp, f.digest).map((a) => a.attestation);
      out({ attestations: atts, note: "Bitcoin attestations must be checked against block headers; use `ots verify` with a local Bitcoin node for authoritative verification." });
      return 0;
    }

    case "export": {
      const store = new FilesystemStore(resolve(str(flags, "dir")));
      const outDir = resolve(str(flags, "out"));
      const r = await exportArchive({ store, outDir, repoRoot: repoRoot(), createdAt: new Date() });
      if (typeof flags.tar === "string") writeTar(outDir, resolve(flags.tar));
      out({ ...r.manifest, snapshot_hash: r.snapshotHash, out: outDir, tar: flags.tar ?? null });
      return 0;
    }

    case "import":
    case "repair": {
      const target = new GuardianNode(new FilesystemStore(resolve(str(flags, "dir"))), str(flags, "genesis-hash"));
      const r = await target.sync([new StorePeerSource("import", new FilesystemStore(resolve(str(flags, "from"))))]);
      out(r);
      return r.ok ? 0 : 1;
    }

    case "rebuild-index": {
      const path = resolve(str(flags, "config"));
      const c = readJsonFile<PublisherNodeConfig>(path);
      const dataDir = resolveFrom(path, c.data_dir);
      const db = new SqliteDatabase(join(dataDir, "humanity.sqlite"));
      await migrate(db, initialMigrations);
      const genesis = readJsonFile<GenesisManifest>(resolveFrom(path, c.genesis_file));
      const r = await rebuildIndex(db, new FilesystemStore(join(dataDir, "archive")), genesis);
      db.close();
      out(r);
      return r.ok ? 0 : 1;
    }

    case "governance": {
      if (sub === "propose-transition") {
        const genesis = readJsonFile<GenesisManifest>(str(flags, "genesis"));
        const transitions = typeof flags.transitions === "string" ? readJsonFile<GovernanceTransitionCertificate[]>(flags.transitions) : [];
        const gov = replayGovernance(genesis, transitions);
        const current = gov.epochs[gov.epochs.length - 1]!.config;
        const t: GovernanceTransition = {
          protocol: PROTOCOL,
          version: 1,
          type: "governance_transition",
          network_id: genesis.network_id,
          from_epoch: current.epoch,
          to_epoch: current.epoch + 1,
          previous_transition_hash: gov.epochs[gov.epochs.length - 1]!.transition_hash ?? gov.genesis_hash,
          last_finalized_block_hash: str(flags, "last-hash"),
          last_finalized_height: num(flags, "last-height", 0),
          new_config: { ...readJsonFile<object>(str(flags, "new-config")), epoch: current.epoch + 1 } as GovernanceTransition["new_config"],
          reason: str(flags, "reason"),
          created_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
        };
        writeJsonFile(str(flags, "out"), t);
        out({ transition_hash: computeTransitionHash(t), file: str(flags, "out"), next: "Publish for review, then collect Witness signatures with `governance sign-transition`." });
        return 0;
      }
      if (sub === "sign-transition") {
        if (flags["i-understand-this-seals-the-epoch"] !== true) throw new CliError("Signing a transition seals the current epoch on this Witness permanently. Re-run with --i-understand-this-seals-the-epoch");
        const path = resolve(str(flags, "witness-config"));
        const c = readJsonFile<WitnessNodeConfig>(path);
        const { WitnessService } = await import("@humanity/core");
        const db = new SqliteDatabase(join(resolveFrom(path, c.data_dir), "humanity.sqlite"));
        await migrate(db, initialMigrations);
        const genesis = readJsonFile<GenesisManifest>(resolveFrom(path, c.genesis_file));
        const rows = await db.all<{ certificate_json: string }>("SELECT certificate_json FROM governance_transitions ORDER BY to_epoch");
        const w = new WitnessService(db, new FilesystemStore(join(resolveFrom(path, c.data_dir), "archive")), readKeyFile(resolveFrom(path, c.witness_key_file)), genesis, rows.map((r) => JSON.parse(r.certificate_json)), systemClock);
        const sig = await w.signGovernanceTransition(readJsonFile<GovernanceTransition>(str(flags, "transition")));
        db.close();
        writeJsonFile(str(flags, "out"), sig);
        out(sig);
        return 0;
      }
      if (sub === "accept-transition") {
        const k = readKeyFile(str(flags, "key"));
        const sig = acceptTransition(k.secretKey, k.publicKey, readJsonFile<GovernanceTransition>(str(flags, "transition")));
        writeJsonFile(str(flags, "out"), sig);
        out(sig);
        return 0;
      }
      if (sub === "assemble") {
        const t = readJsonFile<GovernanceTransition>(str(flags, "transition"));
        const files = positional.slice(2);
        const sigs = files.map((f) => readJsonFile<{ key_id: string; signature: string; kind?: string }>(f));
        const acceptances = typeof flags.acceptances === "string" ? flags.acceptances.split(",").map((f) => readJsonFile<{ key_id: string; signature: string }>(f)) : [];
        const cert: GovernanceTransitionCertificate = { transition: t, witness_signatures: sigs, acceptance_signatures: acceptances };
        writeJsonFile(str(flags, "out"), cert);
        out({ file: str(flags, "out"), witness_signatures: sigs.length, acceptance_signatures: acceptances.length });
        return 0;
      }
      if (sub === "plan-witnesses") {
        const csv = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string).split(",").map((x) => x.trim()).filter(Boolean) : []);
        const plan = await planWitnessSet({
          network: typeof flags.network === "string" ? flags.network : undefined,
          genesisFile: typeof flags.genesis === "string" ? flags.genesis : undefined,
          transitionsFile: typeof flags.transitions === "string" ? flags.transitions : undefined,
          genesisHash: str(flags, "genesis-hash"),
          add: csv("add"),
          remove: csv("remove"),
          quorum: flags.quorum === undefined ? undefined : num(flags, "quorum", 0),
        });
        writeJsonFile(str(flags, "out"), plan.new_config);
        out({
          ...plan.summary,
          warnings: plan.warnings,
          new_config: str(flags, "out"),
          next: [
            "1. Publish the plan and the warnings for review.",
            "2. governance propose-transition --genesis genesis.json --transitions epochs.json --new-config " + str(flags, "out") + " --last-height N --last-hash HEX --reason TEXT --out transition.json",
            "3. Each current Witness verifies it independently and runs governance sign-transition (this seals its epoch).",
            "4. Each new Witness runs governance accept-transition with its own key.",
            "5. governance assemble ... --acceptances a.json,b.json --out certificate.json",
            "6. Import the certificate everywhere: governance import (Node.js nodes) or POST /v1/admin/governance/transitions (admin request).",
          ],
        });
        return 0;
      }
      if (sub === "verify-transition") {
        try {
          const gov = replayGovernance(readJsonFile<GenesisManifest>(str(flags, "genesis")), readJsonFile<GovernanceTransitionCertificate[]>(str(flags, "transitions")));
          out({ ok: true, epochs: gov.epochs.map((e) => ({ epoch: e.config.epoch, start_height: e.start_height, end_height: e.end_height, transition_hash: e.transition_hash })) });
          return 0;
        } catch (error) {
          out({ ok: false, error: (error as Error).message });
          return 1;
        }
      }
      if (sub === "import") {
        const path = resolve(str(flags, "config"));
        const c = readJsonFile<{ data_dir: string; genesis_file: string }>(path);
        const db = new SqliteDatabase(join(resolveFrom(path, c.data_dir), "humanity.sqlite"));
        await migrate(db, initialMigrations);
        const cert = readJsonFile<GovernanceTransitionCertificate>(str(flags, "certificate"));
        const genesis = readJsonFile<GenesisManifest>(resolveFrom(path, c.genesis_file));
        const existing = (await db.all<{ certificate_json: string }>("SELECT certificate_json FROM governance_transitions ORDER BY to_epoch")).map((r) => JSON.parse(r.certificate_json));
        replayGovernance(genesis, [...existing, cert]);
        await importTransitions(db, [cert]);
        db.close();
        out({ imported: computeTransitionHash(cert.transition) });
        return 0;
      }
      break;
    }

    case "lineage": {
      if (sub === "new-key") {
        const s = newFamilySecret();
        out({ words: familySecretToWords(s), hex: familySecretToHex(s), warning: "Write this down and keep it with family documents. It is shown once and cannot be recovered." });
        return 0;
      }
      if (sub === "tag" || (sub === "find" && flags.dir === undefined)) {
        const tag = await deriveLineageTag(parseFamilyKey(str(flags, "key")), str(flags, "network"));
        out({ lineage_tag: tag, next: "Search for this tag in any archive copy, mirror or the offline reader, or run `humanity lineage find --dir ARCHIVE`." });
        return 0;
      }
      if (sub === "find") {
        // Finds a family's messages in a local archive and opens sealed ones with the family key (Section 47).
        const secret = parseFamilyKey(str(flags, "key"));
        const network = str(flags, "network");
        const tag = await deriveLineageTag(secret, network);
        const store = new FilesystemStore(resolve(str(flags, "dir")));
        const found: Record<string, unknown>[] = [];
        for (const loc of (await listBlocks(store)).blocks) {
          const b = await readBlock(store, loc);
          if (!b) continue;
          for (const e of b.body.entries) {
            if (isTombstone(e)) continue;
            const p = (e as BlockEntry).payload;
            if (p.lineage?.tag !== tag) continue;
            let text: { content: string | null; context_note: string | null } = { content: p.content, context_note: p.context_note };
            let sealed: string | null = null;
            if (p.sealed) {
              try {
                text = openSealedWithFamilySecret(secret, network, p.nonce, p.sealed);
                sealed = "opened";
              } catch {
                sealed = "cannot_open_with_this_key";
              }
            }
            found.push({ message_id: e.message_id, block_height: loc.height, created_at: p.created_at, sealed, ...text });
          }
        }
        out({ lineage_tag: tag, messages: found });
        return 0;
      }
      break;
    }

    case "author": {
      if (sub === "new-key") {
        const k = writeKeyFile(str(flags, "out"), "author key", generateAuthorKey());
        out({ public_key: k.publicKey, key_id: k.keyId });
        return 0;
      }
      if (sub === "verify") {
        const ok = verifyAuthorAttestation(str(flags, "public-key"), str(flags, "message-id"), str(flags, "signature"));
        out({ ok });
        return ok ? 0 : 1;
      }
      break;
    }

    case "context": {
      if (sub === "release") {
        const m = buildContextRelease(resolve(str(flags, "dir")), str(flags, "network"), str(flags, "release"), str(flags, "ai-disclosure", "Drafted with AI assistance; reviewed by human editors."));
        writeJsonFile(str(flags, "out"), { record: m, signatures: [] });
        out({ files: Object.keys(m.files).length, out: str(flags, "out"), next: "Each authorized editor runs `humanity context sign`." });
        return 0;
      }
      if (sub === "sign") {
        const r = addSignature(str(flags, "file"), readKeyFile(str(flags, "key")));
        out({ signatures: r.signatures.length });
        return 0;
      }
      if (sub === "verify") {
        const keys = readJsonFile<string[]>(str(flags, "authorized-keys"));
        const r = verifyRecordFile(str(flags, "file"), keys, typeof flags.dir === "string" ? resolve(flags.dir) : null);
        out(r);
        return r.ok ? 0 : 1;
      }
      break;
    }

    case "collection": {
      if (sub === "create") {
        const curator = readKeyFile(str(flags, "key"));
        const ids = readFileSync(str(flags, "ids"), "utf8").split(/\s+/).filter(Boolean);
        const m = buildCollection(str(flags, "network"), str(flags, "id"), str(flags, "title"), str(flags, "description", ""), ids, curator);
        writeJsonFile(str(flags, "out"), { record: m, signatures: [] });
        addSignature(str(flags, "out"), curator);
        out({ collection_id: m.collection_id, messages: m.message_ids.length, out: str(flags, "out") });
        return 0;
      }
      if (sub === "verify") {
        const r = verifyRecordFile(str(flags, "file"), readJsonFile<string[]>(str(flags, "authorized-keys")), null);
        out(r);
        return r.ok ? 0 : 1;
      }
      break;
    }

    case "deposit": {
      if (sub === "record") {
        recordDeposit(str(flags, "registry"), {
          institution: str(flags, "institution"),
          snapshot_hash: str(flags, "snapshot-hash"),
          identifier: str(flags, "identifier"),
          deposited_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
          verified_at: null,
          status: "submitted",
          note: typeof flags.note === "string" ? flags.note : null,
        });
        out({ recorded: true, next: "Retrieve the deposit from the institution and run `humanity deposit verify`." });
        return 0;
      }
      if (sub === "verify") {
        const r = verifyDepositCopy(resolve(str(flags, "dir")), str(flags, "snapshot-hash"));
        out(r);
        return r.ok ? 0 : 1;
      }
      break;
    }

    case "partner": {
      if (sub === "authorize") {
        const approver = readKeyFile(str(flags, "key"));
        const partnerKey = readKeyFile(str(flags, "partner-key"));
        const record = {
          protocol: "HMP" as const,
          version: 1 as const,
          type: "partner_authorization" as const,
          network_id: str(flags, "network"),
          partner_name: str(flags, "name"),
          partner_key: partnerKey.publicKey,
          valid_from: str(flags, "valid-from", new Date().toISOString().replace(/\.\d{3}Z$/, "Z")),
          valid_until: str(flags, "valid-until"),
          daily_limit: num(flags, "daily-limit", 50),
        };
        const { SEP, signRecord } = await import("@humanity/protocol");
        writeJsonFile(str(flags, "out"), { record, signatures: [signRecord(SEP.PARTNER, record, approver.secretKey, approver.publicKey)] });
        out({ partner_key_id: partnerKey.keyId, out: str(flags, "out"), next: "An operator administrator registers it with POST /v1/admin/partners." });
        return 0;
      }
      break;
    }

    case "genesis-test": {
      if (sub === "run" || sub === "prepare" || sub === "recover") {
        const dir = resolve(str(flags, "dir", "genesis-test-run"));
        const r = await runLocalGenesisTest({ dir, repoRoot: repoRoot(), basePort: num(flags, "base-port", 18800), log: (m) => console.error(`• ${m}`) });
        saveReport(join(dir, "report"), r);
        out({ passed: r.passed, report: join(dir, "report", "genesis-test-report.md"), disclaimer: r.disclaimer });
        return r.passed ? 0 : 1;
      }
      if (sub === "verify") {
        return main(["verify-archive", ...argv.slice(2)]);
      }
      if (sub === "report") {
        const { reportMarkdown } = await import("./genesis-test.js");
        out(reportMarkdown(readJsonFile(str(flags, "file"))));
        return 0;
      }
      break;
    }
  }
  throw new CliError(`Unknown command. Run "humanity help".`);
}

main(process.argv.slice(2)).then(
  (code) => {
    if (typeof code === "number") process.exitCode = code;
  },
  (error) => {
    console.error(error instanceof CliError ? `error: ${error.message}` : `error: ${(error as Error).stack ?? error}`);
    process.exitCode = error instanceof CliError ? error.exitCode : 2;
  },
);
