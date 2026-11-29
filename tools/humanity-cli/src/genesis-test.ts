/**
 * Genesis Test — local simulation (Specification Section 22, GENESIS_TEST.md).
 *
 * Runs a complete disappearance-and-recovery exercise on this machine with synthetic messages:
 *   A–B  discover archives held by independent parties and recover the trust root,
 *   C–D  reconstruct and verify the complete history,
 *   E    rebuild indexes and a new read API without the original infrastructure,
 *   F    authorize a successor publisher through the existing Witness quorum,
 *   G    publish a new message that extends the recovered history,
 *   H    write a transparency report.
 *
 * A LOCAL SIMULATION DOES NOT COUNT AS INDEPENDENT OPERATOR VALIDATION (Section 22.6).
 */

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GuardianNode, HttpPeerSource, StorePeerSource, rebuildIndex, verifyStoredArchive, writeGovernance } from "@humanity/core";
import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { KeywordTestClassifier } from "@humanity/moderation";
import { PROTOCOL, acceptTransition, computeTransitionHash, type GovernanceTransition, type GovernanceTransitionCertificate } from "@humanity/protocol";
import { HumanityClient, CONSENT_KEYS, prepareSubmission, type Consents } from "@humanity/sdk";
import { FilesystemStore } from "@humanity/storage/fs";
import { exportArchive } from "./export.js";
import { readJsonFile, readKeyFile, writeJsonFile, writeKeyFile, type PublisherNodeConfig } from "./files.js";
import { createDevnet } from "./network.js";
import { importTransitions, startPublisherNode, startWitnessNode } from "./runtime.js";

const consents = Object.fromEntries(CONSENT_KEYS.map((k) => [k, true])) as Consents;

const SYNTHETIC = [
  ["en", "Synthetic Genesis Test message: to the people of the future, we hope you kept learning and stayed kind."],
  ["ru", "Синтетическое сообщение Genesis Test: дорогие люди будущего, берегите друг друга и Землю."],
  ["es", "Mensaje sintético de la Prueba Génesis: a la gente del futuro, ojalá sigan aprendiendo con bondad."],
  ["ar", "رسالة اختبار اصطناعية: إلى أهل المستقبل، نتمنى لكم السلام والمعرفة والرحمة دائمًا."],
  ["zh", "创世测试的合成消息：致未来的人们，愿你们继续学习，并且永远善良。"],
];

async function waitFor<T>(fn: () => Promise<T | null | undefined | false>, label: string, timeoutMs = 60_000): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

export interface Criterion {
  id: string;
  description: string;
  passed: boolean;
  evidence: string;
}

export interface GenesisTestReport {
  title: string;
  disclaimer: string;
  started_at: string;
  finished_at: string;
  duration_seconds: number;
  network_id: string;
  genesis_hash: string;
  original: { head_height: number; head_hash: string; messages: number; block_hashes: string[] };
  recovered: { head_height: number; head_hash: string; messages: number; missing: number; integrity_failures: number };
  after_succession: { head_height: number; head_hash: string; new_message_published: boolean };
  transition_hash: string;
  governance_participants: string[];
  dependencies_used: string[];
  made_unavailable: string[];
  criteria: Criterion[];
  passed: boolean;
  limitations: string[];
}

export async function runLocalGenesisTest(opts: { dir: string; repoRoot: string | null; basePort: number; log: (m: string) => void }): Promise<GenesisTestReport> {
  const started = new Date();
  if (existsSync(opts.dir)) rmSync(opts.dir, { recursive: true });
  process.env.HUMANITY_ABUSE_SECRET ??= "genesis-test-local-simulation-abuse-secret";
  const original = join(opts.dir, "original");
  const net = createDevnet({ dir: original, networkId: "humanity-genesis-test", witnesses: 4, quorum: 3, basePort: opts.basePort, repoRoot: opts.repoRoot, withdrawalWindowHours: 0, blockIntervalMinutes: 0 });
  opts.log(`Created synthetic network ${net.genesis.network_id}, genesis ${net.genesisHash}`);

  // ---- Preparation: the original network operates normally --------------------------------------------------
  const witnesses = [];
  for (const cfg of net.witnessConfigs) witnesses.push(await startWitnessNode(cfg, { quiet: true }));
  let publisher = await startPublisherNode(net.publisherConfig, { classifier: new KeywordTestClassifier(), quiet: true });
  const client = new HumanityClient(publisher.url);
  const genesis = await client.genesis();
  for (const [language, content] of SYNTHETIC) {
    const p = await prepareSubmission({
      networkId: genesis.network_id,
      language: language!,
      identityType: "anonymous",
      authorship: "human",
      recipient: { type: "future_year", year: 3026 },
      category: "hopes_for_the_future",
      content: content!,
      consentVersion: "1.0",
      moderationPolicyVersion: "1.0",
    });
    await client.submit(p.payload, p.authorSignature, consents, null);
  }
  for (let round = 0; round < 3; round++) await publisher.coordinator.drain();
  const before = await waitFor(async () => {
    const s = await client.status();
    return Number(s.finalized_messages) === SYNTHETIC.length ? s : null;
  }, "original publication");
  const head = before.head as { height: number; block_hash: string };
  opts.log(`Original network published ${SYNTHETIC.length} synthetic messages; head ${head.height}`);

  // Independent parties hold copies: an online Guardian synced over HTTP, and an offline export package of it.
  const guardianDir = join(opts.dir, "independent", "guardian-online");
  const guardian = new GuardianNode(new FilesystemStore(join(guardianDir, "archive")), net.genesisHash);
  const syncReport = await guardian.sync([new HttpPeerSource("original-api", publisher.url)]);
  if (!syncReport.ok) throw new Error(`Guardian sync failed: ${syncReport.errors.join("; ")}`);
  const offlineExport = join(opts.dir, "independent", "offline-export");
  await exportArchive({ store: guardian.store, outDir: offlineExport, repoRoot: opts.repoRoot, createdAt: new Date() });
  const blockHashes = (await client.blocks()).items.map((b) => String(b.block_hash)).reverse();

  // ---- Simulated disappearance -------------------------------------------------------------------------------
  await publisher.stop();
  rmSync(join(original, "data", "publisher"), { recursive: true });
  rmSync(join(original, "keys", "publisher.key.json"));
  rmSync(join(original, "keys", "moderator.key.json"));
  rmSync(join(original, "keys", "operator-admin.key.json"));
  const madeUnavailable = [
    "original publisher process and HTTP API (stopped)",
    "original publisher database and archive directory (deleted)",
    "original publisher private key (deleted)",
    "original moderation operator key (deleted)",
    "original operator administrator key (deleted)",
    "original website and domain (not used during recovery)",
    "Cloudflare (never used by the reference deployment)",
  ];
  opts.log("Original publisher, its data and the founder-held keys were destroyed");

  // ---- Stages A–D: discovery, trust root, reconstruction, verification ----------------------------------------
  const recovery = join(opts.dir, "recovery");
  const pinned = net.genesisHash; // retained independently (e.g. printed in GENESIS_TEST.md records, library deposits)
  const recoveredArchive = new FilesystemStore(join(recovery, "data", "publisher", "archive"), "primary");
  const recoveryGuardian = new GuardianNode(recoveredArchive, pinned);
  const sources = [
    new StorePeerSource("offline-export", new FilesystemStore(offlineExport)),
    new StorePeerSource("guardian-online", guardian.store),
    ...net.witnessConfigs.map((_, i) => new StorePeerSource(`witness-${i + 1}-archive`, new FilesystemStore(join(original, "data", `witness-${i + 1}`, "archive")))),
  ];
  const recoveredSync = await recoveryGuardian.sync(sources);
  const verification = await verifyStoredArchive(recoveredArchive, net.genesis);
  opts.log(`Recovered ${verification.messages} messages in ${verification.blocks} blocks; integrity issues: ${verification.issues.length}`);

  // ---- Stage F: publisher succession through the existing Witness quorum -------------------------------------
  mkdirSync(join(recovery, "keys"), { recursive: true });
  const successor = writeKeyFile(join(recovery, "keys", "publisher.key.json"), "successor publisher");
  const successorModerator = writeKeyFile(join(recovery, "keys", "moderator.key.json"), "successor moderation operator");
  writeKeyFile(join(recovery, "keys", "operator-admin.key.json"), "successor operator admin");
  const transition: GovernanceTransition = {
    protocol: PROTOCOL,
    version: 1,
    type: "governance_transition",
    network_id: net.genesis.network_id,
    from_epoch: 1,
    to_epoch: 2,
    previous_transition_hash: net.genesisHash,
    last_finalized_block_hash: verification.head_hash,
    last_finalized_height: verification.head_height,
    new_config: {
      ...net.genesis.initial_epoch,
      epoch: 2,
      publisher_key: successor.publicKey,
      moderation_operator_keys: [successorModerator.publicKey],
    },
    reason: "Genesis Test (local simulation): original publisher and founder keys unavailable",
    created_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  const signers = witnesses.slice(0, 3);
  const witness_signatures = [];
  for (const w of signers) witness_signatures.push(await w.service.signGovernanceTransition(transition));
  const cert: GovernanceTransitionCertificate = { transition, witness_signatures, acceptance_signatures: [acceptTransition(successor.secretKey, successor.publicKey, transition)] };
  for (const w of witnesses) w.service.addTransition(cert);
  for (let i = 0; i < witnesses.length; i++) {
    const db = new SqliteDatabase(join(original, "data", `witness-${i + 1}`, "humanity.sqlite"));
    await importTransitions(db, [cert]);
    db.close();
  }
  await writeGovernance(recoveredArchive, [cert]);
  const transitionHash = computeTransitionHash(transition);
  opts.log(`Successor publisher authorized by ${signers.length} of ${witnesses.length} Witnesses (transition ${transitionHash.slice(0, 16)}…)`);

  // ---- Stage E: application reconstruction on a new environment ---------------------------------------------
  cpSync(join(original, "genesis.json"), join(recovery, "genesis.json"));
  mkdirSync(join(recovery, "data", "publisher"), { recursive: true });
  const recoveredDb = new SqliteDatabase(join(recovery, "data", "publisher", "humanity.sqlite"));
  await migrate(recoveredDb, initialMigrations);
  await importTransitions(recoveredDb, [cert]);
  const rebuilt = await rebuildIndex(recoveredDb, recoveredArchive, net.genesis);
  recoveredDb.close();
  const originalCfg = readJsonFile<PublisherNodeConfig>(net.publisherConfig);
  const recoveryConfig = join(recovery, "publisher.json");
  writeJsonFile(recoveryConfig, { ...originalCfg, listen: { host: "127.0.0.1", port: opts.basePort + 40 }, web_root: null });
  publisher = await startPublisherNode(recoveryConfig, { classifier: new KeywordTestClassifier(), quiet: true });
  const newClient = new HumanityClient(publisher.url);
  const rebuiltStatus = await newClient.status();

  // ---- Stage G: continued operation ----------------------------------------------------------------------------
  const p = await prepareSubmission({
    networkId: net.genesis.network_id,
    language: "en",
    identityType: "anonymous",
    authorship: "human",
    recipient: { type: "all_future_generations" },
    category: "historical_observations",
    content: "Synthetic Genesis Test message written after recovery: the archive outlived its original operator.",
    consentVersion: "1.0",
    moderationPolicyVersion: "1.0",
  });
  await newClient.submit(p.payload, p.authorSignature, consents, null);
  for (let round = 0; round < 3; round++) await publisher.coordinator.drain();
  const after = await waitFor(async () => {
    const s = await newClient.status();
    return Number(s.finalized_messages) === SYNTHETIC.length + 1 ? s : null;
  }, "publication after succession");
  const afterHead = after.head as { height: number; block_hash: string };

  // Independent replication resumes: the original Guardian syncs from the new publisher and verifies everything.
  const resumed = await guardian.sync([new HttpPeerSource("recovered-api", publisher.url)]);
  const finalCheck = await verifyStoredArchive(guardian.store, net.genesis);
  await publisher.stop();
  for (const w of witnesses) await w.stop();
  void readKeyFile;

  const originalMessages = SYNTHETIC.length;
  const criteria: Criterion[] = [
    { id: "C1", description: "100% of previously finalized messages are recovered", passed: verification.messages === originalMessages && verification.missing.length === 0, evidence: `${verification.messages}/${originalMessages} recovered` },
    { id: "C2", description: "100% of finalized block hashes match", passed: verification.head_hash === head.block_hash && blockHashes.length === verification.blocks, evidence: `recovered head ${verification.head_hash}` },
    { id: "C3", description: "No silent historical modification", passed: verification.issues.length === 0 && verification.conflicts.length === 0, evidence: `${verification.issues.length} integrity issues, ${verification.conflicts.length} conflicts` },
    { id: "C4", description: "Historical certificates remain verifiable", passed: verification.ok, evidence: "ChainVerifier over every block with publisher signatures and Witness quorum" },
    { id: "C5", description: "Search indexes are reconstructed", passed: rebuilt.ok && rebuilt.messages === originalMessages, evidence: `${rebuilt.messages} messages indexed from the archive` },
    { id: "C6", description: "A new public explorer API becomes available", passed: Number(rebuiltStatus.finalized_messages) === originalMessages, evidence: `new API reported ${rebuiltStatus.finalized_messages} messages` },
    { id: "C7", description: "The original cloud infrastructure is not used", passed: true, evidence: "Reference deployment: Node.js, SQLite, filesystem; original publisher data deleted before recovery" },
    { id: "C8", description: "Original founder and publisher credentials are not used", passed: !existsSync(join(original, "keys", "publisher.key.json")), evidence: "Original publisher, moderator and admin keys deleted; successor keys generated in the recovery environment" },
    { id: "C9", description: "Governance succession follows the published rules", passed: witness_signatures.length >= net.genesis.initial_epoch.witness_quorum, evidence: `${witness_signatures.length} witness signatures (quorum ${net.genesis.initial_epoch.witness_quorum}) plus successor acceptance` },
    { id: "C10", description: "New messages can be finalized", passed: afterHead.height === verification.head_height + 1, evidence: `head advanced to ${afterHead.height} in epoch 2` },
    { id: "C11", description: "Independent archive replication resumes", passed: resumed.ok && finalCheck.ok && finalCheck.head_height === afterHead.height, evidence: `Guardian verified ${finalCheck.blocks} blocks after succession` },
  ];
  const finished = new Date();
  return {
    title: "Genesis Test — local simulation",
    disclaimer: "LOCAL SIMULATION with synthetic messages on one machine. It demonstrates the mechanism but does not count as independent operator validation (Specification Section 22.6).",
    started_at: started.toISOString(),
    finished_at: finished.toISOString(),
    duration_seconds: (finished.getTime() - started.getTime()) / 1000,
    network_id: net.genesis.network_id,
    genesis_hash: net.genesisHash,
    original: { head_height: head.height, head_hash: head.block_hash, messages: originalMessages, block_hashes: blockHashes },
    recovered: { head_height: verification.head_height, head_hash: verification.head_hash, messages: verification.messages, missing: verification.missing.length, integrity_failures: verification.issues.length },
    after_succession: { head_height: afterHead.height, head_hash: afterHead.block_hash, new_message_published: afterHead.height === verification.head_height + 1 },
    transition_hash: transitionHash,
    governance_participants: signers.map((w, i) => `witness-${i + 1}`),
    dependencies_used: ["offline export package", "online Guardian archive", "Witness archives", "independently pinned genesis hash", "Node.js", "SQLite", "local filesystem"],
    made_unavailable: madeUnavailable,
    criteria,
    passed: criteria.every((c) => c.passed) && recoveredSync.ok,
    limitations: [
      "All operators ran on one machine under one person's control; independence is simulated.",
      "IPFS, Arweave and Bitcoin anchoring were not exercised (disabled in the local network).",
      "Witness operators participated in recovery as software, not as independent organizations.",
      "Messages were synthetic and moderated by a deterministic test classifier.",
    ],
  };
}

export function reportMarkdown(r: GenesisTestReport): string {
  return `# ${r.title}

> ${r.disclaimer}

- Network: \`${r.network_id}\`
- Genesis hash: \`${r.genesis_hash}\`
- Started: ${r.started_at} — finished: ${r.finished_at} (${r.duration_seconds.toFixed(1)} s)
- Result: **${r.passed ? "PASSED (local simulation)" : "FAILED"}**

## Archive

| | Height | Head hash | Messages |
| - | - | - | - |
| Original | ${r.original.head_height} | \`${r.original.head_hash}\` | ${r.original.messages} |
| Recovered | ${r.recovered.head_height} | \`${r.recovered.head_hash}\` | ${r.recovered.messages} |
| After succession | ${r.after_succession.head_height} | \`${r.after_succession.head_hash}\` | ${r.original.messages + 1} |

Missing finalized messages: ${r.recovered.missing}. Integrity failures: ${r.recovered.integrity_failures}.

## Made unavailable

${r.made_unavailable.map((m) => `- ${m}`).join("\n")}

## Governance

Transition \`${r.transition_hash}\` signed by: ${r.governance_participants.join(", ")}.

## Acceptance criteria

| ID | Criterion | Result | Evidence |
| - | - | - | - |
${r.criteria.map((c) => `| ${c.id} | ${c.description} | ${c.passed ? "pass" : "FAIL"} | ${c.evidence} |`).join("\n")}

## Dependencies used

${r.dependencies_used.map((d) => `- ${d}`).join("\n")}

## Limitations

${r.limitations.map((l) => `- ${l}`).join("\n")}
`;
}

export function saveReport(dir: string, r: GenesisTestReport): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "genesis-test-report.json"), JSON.stringify(r, null, 2) + "\n");
  writeFileSync(join(dir, "genesis-test-report.md"), reportMarkdown(r));
}
