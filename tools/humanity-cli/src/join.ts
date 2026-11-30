/**
 * Joining a network as a Witness candidate or a Guardian in one command (Specification Section 49).
 *
 * `humanity join witness` and `humanity join guardian` create a ready-to-run node directory: the genesis manifest
 * (checked against a hash the operator obtained independently), a key file (mode 0600), the node configuration, a
 * Docker Compose file with an HTTPS reverse proxy, a README with the remaining steps, and the signed enrollment
 * record. Nothing is sent anywhere unless --submit or --announce is given.
 */

import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import {
  GUARDIAN_KINDS,
  ORGANIZATION_TYPES,
  computeGenesisHash,
  formatTimestamp,
  keyIdOf,
  replayGovernance,
  signEnrollment,
  verifyEnrollment,
  type EnrollmentRecord,
  type GenesisManifest,
  type GovernanceTransitionCertificate,
  type GuardianAnnouncement,
  type SignedRecord,
  type WitnessCandidacy,
} from "@humanity/protocol";
import { CliError, readJsonFile, readKeyFile, resolveFrom, writeJsonFile, writeKeyFile, type GuardianNodeConfig, type WitnessNodeConfig } from "./files.js";
import { importTransitions, postEnrollment } from "./runtime.js";

export type FetchFn = typeof fetch;

async function getJson<T>(base: string, path: string, fetchFn: FetchFn): Promise<T> {
  const url = `${base.replace(/\/$/, "")}${path}`;
  let res: Response;
  try {
    res = await fetchFn(url, { headers: { accept: "application/json" } });
  } catch (error) {
    throw new CliError(`Cannot reach ${url}: ${(error as Error).message}`, 1);
  }
  if (!res.ok) throw new CliError(`${url} answered HTTP ${res.status}`, 1);
  return (await res.json()) as T;
}

function ensureEmptyDir(dir: string): void {
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new CliError(`Directory is not empty: ${dir}. Choose a new directory.`);
  mkdirSync(dir, { recursive: true });
}

/**
 * Loads the genesis manifest from a file or from the network and checks it against the independently obtained hash,
 * then loads and verifies the governance history. A network can serve anything; only the pinned hash is trusted.
 */
export async function loadTrustRoot(o: { network?: string; genesisFile?: string; transitionsFile?: string; genesisHash: string; fetchFn: FetchFn }) {
  if (!/^[0-9a-f]{64}$/.test(o.genesisHash)) throw new CliError("--genesis-hash must be 64 lowercase hex characters, obtained from a source independent of the network you contact");
  const genesis = o.genesisFile ? readJsonFile<GenesisManifest>(o.genesisFile) : o.network ? await getJson<GenesisManifest>(o.network, "/v1/network/genesis", o.fetchFn) : null;
  if (!genesis) throw new CliError("Give --network URL or --genesis-file FILE");
  const actual = computeGenesisHash(genesis);
  if (actual !== o.genesisHash) throw new CliError(`The genesis manifest has hash ${actual}, not the pinned ${o.genesisHash}. Do not continue: you may be talking to a different or forged network.`, 1);
  const transitions = o.transitionsFile
    ? readJsonFile<GovernanceTransitionCertificate[]>(o.transitionsFile)
    : o.network
      ? await getJson<GovernanceTransitionCertificate[]>(o.network, "/v1/governance/epochs", o.fetchFn)
      : [];
  let gov;
  try {
    gov = replayGovernance(genesis, transitions);
  } catch (error) {
    throw new CliError(`The governance history does not verify against the pinned genesis: ${(error as Error).message}`, 1);
  }
  return { genesis, transitions, gov, current: gov.epochs[gov.epochs.length - 1]!.config };
}

function hostOf(url: string): string {
  return new URL(url).host;
}

function caddyfile(endpoint: string, upstream: string): string {
  return `# HTTPS reverse proxy for ${endpoint}. Caddy obtains and renews a certificate automatically.
# The DNS name must point to this machine and ports 80 and 443 must be reachable.
${hostOf(endpoint)} {
\treverse_proxy ${upstream}
\theader -Server
}
`;
}

export interface JoinWitnessOptions {
  network?: string;
  genesisFile?: string;
  transitionsFile?: string;
  genesisHash: string;
  dir: string;
  endpoint: string;
  jurisdiction: string;
  provider: string;
  organizationType: string;
  name: string | null;
  contact: string | null;
  conflicts: string;
  fingerprintUrls: string[];
  /** Use an existing key file (for example one created on an offline machine during a key ceremony). */
  keyFile?: string;
  port: number;
  docker: boolean;
  submit: boolean;
  now?: Date;
  fetchFn?: FetchFn;
}

export async function joinWitness(o: JoinWitnessOptions) {
  const fetchFn = o.fetchFn ?? fetch;
  if (!(ORGANIZATION_TYPES as readonly string[]).includes(o.organizationType)) throw new CliError(`--organization-type must be one of: ${ORGANIZATION_TYPES.join(", ")}`);
  if (o.submit && !o.network) throw new CliError("--submit needs --network URL");
  const trust = await loadTrustRoot({ ...o, fetchFn });
  const dir = resolve(o.dir);
  ensureEmptyDir(dir);

  const keyPath = join(dir, "keys", "witness.key.json");
  const key = o.keyFile ? readKeyFile(resolve(o.keyFile)) : writeKeyFile(keyPath, `Witness key for ${trust.genesis.network_id}`);
  if (trust.current.publisher_key === key.publicKey) throw new CliError("This key is the network's publisher key. A Witness needs its own key.");
  const keyFileForConfig = o.keyFile ? resolve(o.keyFile) : "keys/witness.key.json";

  const record: WitnessCandidacy = {
    protocol: "HMP",
    version: 1,
    type: "witness_candidacy",
    network_id: trust.genesis.network_id,
    public_key: key.publicKey,
    endpoint: o.endpoint.replace(/\/$/, ""),
    operator: { name: o.name, organization_type: o.organizationType as WitnessCandidacy["operator"]["organization_type"], jurisdiction: o.jurisdiction.toUpperCase(), infrastructure_provider: o.provider },
    fingerprint_urls: o.fingerprintUrls,
    contact: o.contact,
    conflicts: o.conflicts,
    status: "active",
    created_at: formatTimestamp(o.now ?? new Date()),
  };
  const signed = signEnrollment(record, key.secretKey);
  const check = verifyEnrollment(signed, trust.genesis.network_id);
  if (!check.ok) throw new CliError(`The candidacy is not valid: ${check.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);

  writeJsonFile(join(dir, "genesis.json"), trust.genesis);
  const config: WitnessNodeConfig = {
    role: "witness",
    data_dir: "data",
    genesis_file: "genesis.json",
    pinned_genesis_hash: o.genesisHash,
    listen: { host: o.docker ? "0.0.0.0" : "127.0.0.1", port: o.port },
    witness_key_file: keyFileForConfig,
  };
  writeJsonFile(join(dir, "witness.json"), config);
  mkdirSync(join(dir, "data"), { recursive: true });
  const db = new SqliteDatabase(join(dir, "data", "humanity.sqlite"));
  await migrate(db, initialMigrations);
  await importTransitions(db, trust.transitions);
  db.close();
  writeJsonFile(join(dir, "candidacy.json"), signed);
  writeFileSync(join(dir, "Caddyfile"), caddyfile(record.endpoint, o.docker ? `witness:${o.port}` : `127.0.0.1:${o.port}`));
  writeFileSync(
    join(dir, "docker-compose.yml"),
    `# Humanity Witness for ${trust.genesis.network_id}. Build the image first from the source release:
#   docker build -f infrastructure/docker/Dockerfile -t humanity-node .
# Then, in this directory:  docker compose up -d
services:
  witness:
    image: humanity-node
    command: ["witness", "start", "--config", "/witness/witness.json"]
    volumes: ["./:/witness"]
    restart: unless-stopped
  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro", "caddy-data:/data"]
    restart: unless-stopped
    depends_on: [witness]
volumes:
  caddy-data: {}
`,
  );
  const keyId = keyIdOf(key.publicKey);
  writeFileSync(
    join(dir, "README.txt"),
    `HUMANITY WITNESS CANDIDATE — ${trust.genesis.network_id}
${"=".repeat(60)}

Key id (publish this):  ${keyId}
Endpoint:               ${record.endpoint}
Genesis hash (pinned):  ${o.genesisHash}

The key file ${o.keyFile ? resolve(o.keyFile) : "keys/witness.key.json"} is SECRET. Never copy it into backups of this
directory, never upload it, never send it to anyone, including the project.

NEXT STEPS (docs/participants/WITNESS_GUIDE.md explains each one)
  1. Start the node:
       ${o.docker ? "docker compose up -d" : "humanity witness start --config witness.json   (and run Caddy with the Caddyfile, or your own HTTPS proxy)"}
  2. Check it from outside:
       humanity witness check --config witness.json --endpoint ${record.endpoint}
  3. Publish the key id above in at least two places you control and the project does not
     (your website, a signed statement in your own repository, a mailing list post), then
     re-sign the candidacy with those URLs:
       humanity enrollment resign --file candidacy.json --key ${keyFileForConfig} --fingerprint-urls URL1,URL2
  4. Submit the candidacy (it is public; it contains no secret):
       humanity enrollment submit --network ${o.network ?? "<network URL>"} --file candidacy.json
  5. Wait for review. The current Witnesses decide independently. If they add your key, you will receive
     a governance transition to accept:
       humanity governance accept-transition --key ${keyFileForConfig} --transition transition.json --out acceptance.json
     and, once it is certified, import it:
       humanity governance import --config witness.json --certificate certificate.json
`,
  );
  let submitted: Record<string, unknown> | null = null;
  if (o.submit) submitted = await postEnrollment(o.network!, signed, fetchFn);
  return { dir, key_id: keyId, endpoint: record.endpoint, network_id: trust.genesis.network_id, epoch: trust.current.epoch, candidacy: join(dir, "candidacy.json"), submitted, readme: join(dir, "README.txt") };
}

export interface JoinGuardianOptions {
  network?: string;
  genesisFile?: string;
  transitionsFile?: string;
  genesisHash: string;
  dir: string;
  kind: string;
  endpoint: string | null;
  label: string | null;
  region: string | null;
  port: number;
  docker: boolean;
  announce: boolean;
  now?: Date;
  fetchFn?: FetchFn;
}

export async function joinGuardian(o: JoinGuardianOptions) {
  const fetchFn = o.fetchFn ?? fetch;
  if (!(GUARDIAN_KINDS as readonly string[]).includes(o.kind)) throw new CliError(`--kind must be one of: ${GUARDIAN_KINDS.join(", ")}`);
  if (o.announce && !o.network) throw new CliError("--announce needs --network URL");
  const trust = await loadTrustRoot({ ...o, fetchFn });
  const dir = resolve(o.dir);
  ensureEmptyDir(dir);

  // Other announced mirrors are extra peers: discovery hints only, every block is verified anyway (Section 12.5).
  const peers = new Set<string>(o.network ? [o.network.replace(/\/$/, "")] : []);
  if (o.network) {
    const listed = await getJson<{ endpoint: string | null; receipt_consistent: number | null }[]>(o.network, "/v1/enrollment/guardians", fetchFn).catch(() => []);
    for (const g of listed) if (g.endpoint && g.receipt_consistent === 1) peers.add(g.endpoint.replace(/\/$/, ""));
  }
  const needsKey = o.announce;
  const key = needsKey ? writeKeyFile(join(dir, "keys", "guardian.key.json"), `Guardian key for ${trust.genesis.network_id}`) : null;
  const serves = o.kind !== "offline";
  const config: GuardianNodeConfig = {
    role: "guardian",
    data_dir: "data",
    pinned_genesis_hash: o.genesisHash,
    peers: [...peers],
    listen: serves ? { host: o.docker ? "0.0.0.0" : "127.0.0.1", port: o.port } : null,
    guardian_key_file: key ? "keys/guardian.key.json" : null,
    sync_minutes: o.kind === "offline" ? 1440 : 60,
    report_to: o.announce && o.network ? [o.network.replace(/\/$/, "")] : [],
  };
  writeJsonFile(join(dir, "guardian.json"), config);
  let announcement: SignedRecord<GuardianAnnouncement> | null = null;
  if (key) {
    const record: GuardianAnnouncement = {
      protocol: "HMP",
      version: 1,
      type: "guardian_announcement",
      network_id: trust.genesis.network_id,
      public_key: key.publicKey,
      kind: o.kind as GuardianAnnouncement["kind"],
      endpoint: serves ? (o.endpoint?.replace(/\/$/, "") ?? null) : null,
      label: o.label,
      region: o.region,
      status: "active",
      created_at: formatTimestamp(o.now ?? new Date()),
    };
    announcement = signEnrollment(record, key.secretKey);
    const check = verifyEnrollment(announcement, trust.genesis.network_id);
    if (!check.ok) throw new CliError(`The announcement is not valid: ${check.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
    writeJsonFile(join(dir, "announcement.json"), announcement);
  }
  const publicEndpoint = serves && o.endpoint ? o.endpoint.replace(/\/$/, "") : null;
  if (publicEndpoint) writeFileSync(join(dir, "Caddyfile"), caddyfile(publicEndpoint, o.docker ? `guardian:${o.port}` : `127.0.0.1:${o.port}`));
  writeFileSync(
    join(dir, "docker-compose.yml"),
    `# Humanity Guardian (${o.kind}) for ${trust.genesis.network_id}. Build the image first from the source release:
#   docker build -f infrastructure/docker/Dockerfile -t humanity-node .
# Then, in this directory:  docker compose up -d
services:
  guardian:
    image: humanity-node
    command: ["guardian", "start", "--config", "/guardian/guardian.json"]
    volumes: ["./:/guardian"]
    restart: unless-stopped
${
  publicEndpoint
    ? `  caddy:
    image: caddy:2
    ports: ["80:80", "443:443"]
    volumes: ["./Caddyfile:/etc/caddy/Caddyfile:ro", "caddy-data:/data"]
    restart: unless-stopped
    depends_on: [guardian]
volumes:
  caddy-data: {}
`
    : ""
}`,
  );
  writeFileSync(
    join(dir, "README.txt"),
    `HUMANITY GUARDIAN (${o.kind}) — ${trust.genesis.network_id}
${"=".repeat(60)}

Genesis hash (pinned): ${o.genesisHash}
Peers:                 ${[...peers].join(", ") || "(none: add peer URLs or local_sources to guardian.json)"}
Announced:             ${o.announce ? "yes (signed receipts are sent after each verified sync)" : "no (private Guardian; nothing is sent anywhere)"}

NEXT STEPS (docs/participants/GUARDIAN_GUIDE.md explains each one)
  1. First sync and verification:
       humanity sync --config guardian.json
  2. Keep it running:
       ${o.docker ? "docker compose up -d" : "humanity guardian start --config guardian.json"}
  3. Check your copy at any time, without network access:
       humanity verify-archive --dir data/archive --genesis-hash ${o.genesisHash}
${
  key
    ? `  4. Announce or update the listing (optional):
       humanity enrollment submit --network ${o.network ?? "<network URL>"} --file announcement.json
     To stop being listed:
       humanity enrollment resign --file announcement.json --key keys/guardian.key.json --withdraw
       humanity enrollment submit --network ${o.network ?? "<network URL>"} --file announcement.json
`
    : `  4. To be listed publicly later (optional): re-run with --announce in a new directory, or see the guide.
`
}`,
  );
  let announced: Record<string, unknown> | null = null;
  if (o.announce && announcement) announced = await postEnrollment(o.network!, announcement, fetchFn);
  return { dir, network_id: trust.genesis.network_id, kind: o.kind, peers: [...peers], key_id: key?.keyId ?? null, announced, readme: join(dir, "README.txt") };
}

/**
 * Announces an existing (private) Guardian: creates its key if needed, enables receipts in guardian.json, signs an
 * announcement and submits it.
 */
export async function announceGuardian(o: { config: string; network: string; kind?: string; endpoint?: string | null; label?: string | null; region?: string | null; now?: Date; fetchFn?: FetchFn }) {
  const fetchFn = o.fetchFn ?? fetch;
  const configPath = resolve(o.config);
  const c = readJsonFile<GuardianNodeConfig>(configPath);
  const network = o.network.replace(/\/$/, "");
  const trust = await loadTrustRoot({ network, genesisHash: c.pinned_genesis_hash, fetchFn });
  let keyFile = c.guardian_key_file;
  if (!keyFile) {
    keyFile = "keys/guardian.key.json";
    writeKeyFile(resolveFrom(configPath, keyFile), `Guardian key for ${trust.genesis.network_id}`);
  }
  const key = readKeyFile(resolveFrom(configPath, keyFile));
  const kind = (o.kind ?? (c.listen ? "full" : "offline")) as GuardianAnnouncement["kind"];
  if (!(GUARDIAN_KINDS as readonly string[]).includes(kind)) throw new CliError(`--kind must be one of: ${GUARDIAN_KINDS.join(", ")}`);
  const record: GuardianAnnouncement = {
    protocol: "HMP",
    version: 1,
    type: "guardian_announcement",
    network_id: trust.genesis.network_id,
    public_key: key.publicKey,
    kind,
    endpoint: kind === "offline" ? null : (o.endpoint?.replace(/\/$/, "") ?? null),
    label: o.label ?? null,
    region: o.region ?? null,
    status: "active",
    created_at: formatTimestamp(o.now ?? new Date()),
  };
  const signed = signEnrollment(record, key.secretKey);
  const check = verifyEnrollment(signed, trust.genesis.network_id);
  if (!check.ok) throw new CliError(`The announcement is not valid: ${check.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  const submitted = await postEnrollment(network, signed, fetchFn);
  writeJsonFile(resolveFrom(configPath, "announcement.json"), signed, true);
  const reportTo = new Set([...(c.report_to ?? []), network]);
  writeJsonFile(configPath, { ...c, guardian_key_file: keyFile, report_to: [...reportTo] }, true);
  return { key_id: key.keyId, announcement: resolveFrom(configPath, "announcement.json"), report_to: [...reportTo], submitted };
}

/** Re-signs an enrollment record with a fresh timestamp, optionally changing fields (Section 49.2: newer records replace older ones). */
export function resignEnrollment(
  file: string,
  keyFile: string,
  changes: { withdraw?: boolean; endpoint?: string; fingerprintUrls?: string[]; contact?: string; label?: string; region?: string },
  now = new Date(),
): SignedRecord<EnrollmentRecord> {
  const signed = readJsonFile<SignedRecord<EnrollmentRecord>>(file);
  const key = readKeyFile(keyFile);
  const r = { ...signed.record } as EnrollmentRecord;
  if (r.public_key !== key.publicKey) throw new CliError("The key file does not match the record's public key");
  if (r.type === "availability_receipt") throw new CliError("Availability receipts are created by the Guardian after each sync, not re-signed");
  if (changes.withdraw) r.status = "withdrawn";
  if (changes.endpoint !== undefined) r.endpoint = changes.endpoint.replace(/\/$/, "");
  if (r.type === "witness_candidacy") {
    if (changes.fingerprintUrls?.length) r.fingerprint_urls = changes.fingerprintUrls;
    if (changes.contact !== undefined) r.contact = changes.contact;
  } else {
    if (changes.label !== undefined) r.label = changes.label;
    if (changes.region !== undefined) r.region = changes.region;
  }
  r.created_at = formatTimestamp(now);
  const out = signEnrollment(r, key.secretKey);
  const v = verifyEnrollment(out);
  if (!v.ok) throw new CliError(`The re-signed record is not valid: ${v.issues.map((i) => `${i.path}: ${i.message}`).join("; ")}`);
  writeJsonFile(file, out, true);
  return out;
}

/** Checks a running Witness from the outside: reachable over its public endpoint, right key, right network. */
export async function checkWitness(configPath: string, endpoint: string, fetchFn: FetchFn = fetch) {
  const c = readJsonFile<WitnessNodeConfig>(configPath);
  const key = readKeyFile(resolveFrom(configPath, c.witness_key_file));
  const checks: { check: string; ok: boolean; detail: string }[] = [];
  const add = (check: string, ok: boolean, detail: string) => checks.push({ check, ok, detail });
  add("endpoint uses https", endpoint.startsWith("https://"), endpoint.startsWith("https://") ? endpoint : "Production networks accept only https endpoints");
  try {
    const started = Date.now();
    const res = await fetchFn(`${endpoint.replace(/\/$/, "")}/v1/witness/status`, { headers: { accept: "application/json" } });
    const ms = Date.now() - started;
    add("status endpoint answers", res.ok, `HTTP ${res.status} in ${ms} ms`);
    if (res.ok) {
      const s = (await res.json()) as { key_id?: string; genesis_hash?: string; head_height?: number; sealed_epochs?: number[] };
      add("serves this key", s.key_id === key.keyId, `key_id ${s.key_id}`);
      add("pins the same genesis", s.genesis_hash === c.pinned_genesis_hash, `genesis_hash ${s.genesis_hash}`);
      add("reports a head", Number.isSafeInteger(s.head_height), `head_height ${s.head_height}`);
      const date = res.headers.get("date");
      if (date) {
        const skew = Math.abs(Date.parse(date) - Date.now()) / 1000;
        add("clock within 60 s of this machine", skew < 60, `${Math.round(skew)} s difference`);
      }
    }
  } catch (error) {
    add("status endpoint answers", false, (error as Error).message);
  }
  return { ok: checks.every((x) => x.ok), key_id: key.keyId, checks };
}

/**
 * Builds the new epoch configuration that adds candidates (and optionally removes keys), for
 * `governance propose-transition --new-config`. It checks every candidacy and reports independence warnings.
 */
export async function planWitnessSet(o: {
  network?: string;
  genesisFile?: string;
  transitionsFile?: string;
  genesisHash: string;
  add: string[];
  remove: string[];
  quorum?: number;
  fetchFn?: FetchFn;
}) {
  const fetchFn = o.fetchFn ?? fetch;
  const trust = await loadTrustRoot({ ...o, fetchFn });
  const current = trust.current;
  let published: { candidacy: SignedRecord<WitnessCandidacy> }[] = [];
  if (o.network) published = await getJson<typeof published>(o.network, "/v1/enrollment/witness-candidacies", fetchFn).catch(() => []);
  const candidacies: WitnessCandidacy[] = [];
  for (const ref of o.add) {
    const signed = existsSync(ref) ? readJsonFile<SignedRecord<WitnessCandidacy>>(ref) : published.find((p) => keyIdOf(p.candidacy.record.public_key) === ref)?.candidacy;
    if (!signed) throw new CliError(`No candidacy found for ${ref} (give a candidacy file or a key id published on --network)`);
    const v = verifyEnrollment(signed, trust.genesis.network_id);
    if (!v.ok || v.record.type !== "witness_candidacy") throw new CliError(`Candidacy ${ref} does not verify: ${v.ok ? "not a witness candidacy" : v.issues.map((i) => i.message).join("; ")}`);
    if (v.record.status !== "active") throw new CliError(`Candidacy ${ref} is withdrawn`);
    candidacies.push(v.record);
  }
  const removeIds = new Set(o.remove);
  for (const id of removeIds) if (!current.witness_keys.some((k) => keyIdOf(k) === id)) throw new CliError(`Key ${id} is not a Witness in epoch ${current.epoch}`);
  const keys = current.witness_keys.filter((k) => !removeIds.has(keyIdOf(k)));
  for (const c of candidacies) {
    if (c.public_key === current.publisher_key) throw new CliError(`Candidate ${keyIdOf(c.public_key)} is the publisher key`);
    if (!keys.includes(c.public_key)) keys.push(c.public_key);
  }
  const n = keys.length;
  const f = Math.floor((n - 1) / 3);
  const recommended = n - f; // smallest quorum that is at least 2f+1 and tolerates f unavailable Witnesses
  const quorum = o.quorum ?? Math.max(recommended, Math.floor(n / 2) + 1);
  if (quorum <= n / 2 || quorum > n) throw new CliError(`Quorum ${quorum} is invalid for ${n} Witnesses: it must be a strict majority and at most ${n}`);
  const warnings: string[] = [];
  if (n < 4) warnings.push(`Only ${n} Witnesses: the production target is at least 4 independent operators (Specification 9.1).`);
  const minSafe = Math.floor((n + f) / 2) + 1; // GOVERNANCE.md 6.3: any two quorums share at least f + 1 Witnesses
  if (quorum < minSafe) warnings.push(`Quorum ${quorum} is below floor((n + f) / 2) + 1 = ${minSafe} for n = ${n}, f = ${f} (GOVERNANCE.md 6.3).`);
  if (quorum > n - f) warnings.push(`Quorum ${quorum} cannot be reached if ${f} Witness(es) are unavailable; the largest live quorum is ${n - f}.`);
  const described = keys.map((k) => candidacies.find((c) => c.public_key === k) ?? published.find((p) => p.candidacy.record.public_key === k)?.candidacy.record ?? null);
  const undescribed = described.filter((d) => d === null).length;
  if (undescribed) warnings.push(`${undescribed} Witness key(s) in the new set have no public candidacy; their independence cannot be checked from records.`);
  const jurisdictions = new Set(described.filter(Boolean).map((d) => d!.operator.jurisdiction));
  const providers = new Set(described.filter(Boolean).map((d) => d!.operator.infrastructure_provider.toLowerCase()));
  if (jurisdictions.size < Math.min(3, n)) warnings.push(`Described Witnesses span ${jurisdictions.size} jurisdiction(s); the target is at least 3.`);
  if (providers.size < Math.min(3, n)) warnings.push(`Described Witnesses use ${providers.size} infrastructure provider(s); the target is at least 3.`);
  for (const c of candidacies) if (c.fingerprint_urls.length < 2) warnings.push(`Candidate ${keyIdOf(c.public_key).slice(0, 16)} lists ${c.fingerprint_urls.length} fingerprint publication(s); onboarding asks for at least 2 independent channels. Check them by hand.`);
  const { epoch: _epoch, ...rest } = current;
  void _epoch;
  return {
    new_config: { ...rest, witness_keys: keys, witness_quorum: quorum },
    summary: {
      from_epoch: current.epoch,
      witnesses: n,
      quorum,
      tolerates_faulty: f,
      added: candidacies.map((c) => keyIdOf(c.public_key)),
      removed: [...removeIds],
      new_keys_that_must_accept: candidacies.filter((c) => !current.witness_keys.includes(c.public_key)).map((c) => ({ key_id: keyIdOf(c.public_key), endpoint: c.endpoint })),
    },
    warnings,
  };
}
