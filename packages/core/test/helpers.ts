import { initialMigrations, migrate } from "@humanity/database";
import { SqliteDatabase } from "@humanity/database/sqlite";
import { KeywordTestClassifier } from "@humanity/moderation";
import {
  buildMessagePayload,
  computeMessageId,
  signAuthorAttestation,
  testing,
  type GovernanceTransitionCertificate,
  type KeyPair,
  type MessageDraft,
} from "@humanity/protocol";
import { MemoryStore } from "@humanity/storage";
import {
  ManualClock,
  PublicationCoordinator,
  ReadService,
  ReviewService,
  SubmissionService,
  WitnessService,
  defaultSettings,
  type NodeConfig,
  type WitnessApi,
} from "../src/index.js";

export const CONSENTS = {
  public: true,
  permanent_copies: true,
  may_be_impossible_to_delete: true,
  operator_may_lose_control: true,
  no_unauthorized_personal_information: true,
  indefinite_access: true,
  has_right_to_publish: true,
  meets_minimum_age: true,
};

export async function memoryDb(): Promise<SqliteDatabase> {
  const db = new SqliteDatabase(":memory:");
  await migrate(db, initialMigrations);
  return db;
}

/** Wraps a Witness so tests can take it offline. */
export class FlakyWitness implements WitnessApi {
  online = true;
  constructor(readonly inner: WitnessService) {}
  private check() {
    if (!this.online) throw new Error("witness offline");
  }
  async status() {
    this.check();
    return this.inner.status();
  }
  async propose(p: Parameters<WitnessApi["propose"]>[0]) {
    this.check();
    return this.inner.propose(p);
  }
  async deliverCertificate(c: Parameters<WitnessApi["deliverCertificate"]>[0]) {
    this.check();
    return this.inner.deliverCertificate(c);
  }
}

export async function createNode(opts: { autoApprove?: boolean; start?: Date } = {}) {
  const net = testing.createTestNetwork("humanity-test");
  const clock = new ManualClock(opts.start ?? new Date("2026-11-29T12:00:00Z"));
  const db = await memoryDb();
  const store = new MemoryStore("primary");
  const config: NodeConfig = { environment: "test", genesis: net.genesis, ...defaultSettings(testing.TEST_POLICY, "test-abuse-secret-test-abuse-secret") };
  config.moderation.allowAutoApprove = opts.autoApprove ?? true;
  const transitions: GovernanceTransitionCertificate[] = [];
  const witnessNodes = await Promise.all(
    net.witnesses.map(async (key, i) => {
      const wdb = await memoryDb();
      const wstore = new MemoryStore(`witness-${i + 1}`);
      const service = new WitnessService(wdb, wstore, key, net.genesis, transitions, clock);
      return { key, db: wdb, store: wstore, service, flaky: new FlakyWitness(service) };
    }),
  );
  const submissions = new SubmissionService(db, config, clock, net.moderator, new KeywordTestClassifier());
  const review = new ReviewService(db, config, clock, submissions);
  const coordinator = new PublicationCoordinator({
    db,
    config,
    clock,
    publisher: net.publisher,
    witnesses: witnessNodes.map((w, i) => ({ name: `witness-${i + 1}`, client: w.flaky })),
    archiveStores: [store],
    transitions: async () => transitions,
  });
  const read = new ReadService(db, store, config, async () => transitions);
  return { net, clock, db, store, config, transitions, witnessNodes, submissions, review, coordinator, read };
}

export type TestNode = Awaited<ReturnType<typeof createNode>>;

let counter = 0;
export function draft(node: TestNode, overrides: Partial<MessageDraft> = {}): MessageDraft {
  counter++;
  return {
    networkId: node.net.networkId,
    createdAt: node.clock.now(),
    language: "en",
    identityType: "anonymous",
    authorship: "human",
    recipient: { type: "future_year", year: 2126 },
    category: "hopes_for_the_future",
    content: `Dear people of ${2100 + counter}, this is test message ${counter}. I hope you are kind to each other and to the Earth.`,
    consentVersion: "1.0",
    moderationPolicyVersion: testing.TEST_POLICY.version,
    ...overrides,
  };
}

export async function submit(node: TestNode, d: MessageDraft, author?: KeyPair, client = "198.51.100.1") {
  const payload = buildMessagePayload(author ? { ...d, authorPublicKey: author.publicKey } : d);
  const sig = author ? signAuthorAttestation(author.secretKey, computeMessageId(payload)) : null;
  return node.submissions.submit({ payload, author_signature: sig, consents: CONSENTS }, { clientIdentifier: client });
}
