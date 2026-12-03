/**
 * Interoperability between the app's MLS (ts-mls with the HUMANITY cipher suite, src/crypto.ts) and OpenMLS, the
 * independently written and audited Rust implementation (HIP-0003 Section 8). OpenMLS runs as a separate process
 * (tools/mls-interop). Build it once with `cargo build --release` in that folder; without it these tests are skipped
 * and say so.
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { describe, expect, it } from "vitest";
import * as m from "ts-mls";
import { classicalMlsSuite as mlsSuite } from "../src/crypto";

const BIN = join(__dirname, "../../../tools/mls-interop/target/release/humanity-mls-interop");
const built = existsSync(BIN);
if (!built && process.env.HUMANITY_REQUIRE_INTEROP === "1") throw new Error(`CI requires the OpenMLS interop member at ${BIN}`);
if (!built) console.warn(`OpenMLS interop tests skipped: build ${BIN} with cargo build --release`);

const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
const hex = (u: Uint8Array) => Buffer.from(u).toString("hex");
const enc = new TextEncoder();
const dec = new TextDecoder();

/** One OpenMLS member in its own process. */
class OpenMlsMember {
  private proc: ChildProcessWithoutNullStreams;
  private replies: ((v: Record<string, unknown>) => void)[] = [];
  constructor(readonly identity: Uint8Array) {
    this.proc = spawn(BIN, [hex(identity)]);
    createInterface({ input: this.proc.stdout }).on("line", (line) => this.replies.shift()?.(JSON.parse(line) as Record<string, unknown>));
  }
  call(cmd: Record<string, unknown>): Promise<Record<string, any>> {
    return new Promise((resolve, reject) => {
      this.replies.push((v) => (v.error ? reject(new Error(`OpenMLS: ${String(v.error)}`)) : resolve(v)));
      this.proc.stdin.write(JSON.stringify(cmd) + "\n");
    });
  }
  close() {
    this.proc.kill();
  }
}

/** One ts-mls member with the app's cipher suite. */
async function tsMember(identity: Uint8Array) {
  const cs = await mlsSuite();
  const context = { cipherSuite: cs, authService: m.unsafeTestingAuthenticationService };
  const kp = await m.generateKeyPackage({ credential: { credentialType: m.defaultCredentialTypes.basic, identity }, cipherSuite: cs });
  return { cs, context, kp, identity, state: null as m.ClientState | null };
}

const id = (n: number) => new Uint8Array(32).fill(n);
const mailbox = (cs: m.CiphersuiteImpl, s: m.ClientState) => m.mlsExporter(s.keySchedule.exporterSecret, "HMP mailbox 2", new Uint8Array(), 32, cs).then(hex);

describe.skipIf(!built)("MLS interoperability with OpenMLS", () => {
  it("lets a ts-mls group add an OpenMLS member and talk both ways, with the same mailbox", async () => {
    const alice = await tsMember(id(1));
    const bob = new OpenMlsMember(id(2));
    try {
      alice.state = await m.createGroup({ context: alice.context, groupId: enc.encode("group-ts"), keyPackage: alice.kp.publicPackage, privateKeyPackage: alice.kp.privatePackage });
      const bobKp = m.decode(m.keyPackageDecoder, unb64((await bob.call({ op: "keypackage" })).key_package));
      expect(bobKp).toBeTruthy();
      const add = await m.processKeyPackage({ context: alice.context, state: alice.state, keyPackage: bobKp! });
      const commit = await m.createCommit({ context: alice.context, state: alice.state, extraProposals: [add], ratchetTreeExtension: true });
      alice.state = commit.newState;
      await bob.call({ op: "join", welcome: b64(m.encode(m.mlsMessageEncoder, commit.welcome!)) });

      // The mailbox each side derives from the MLS exporter must be the same (HMP-2 Section 4.10).
      expect((await bob.call({ op: "export", label: "HMP mailbox 2", length: 32 })).secret).toBe(await mailbox(alice.cs, alice.state));

      const toBob = await m.createApplicationMessage({ context: alice.context, state: alice.state, message: enc.encode("Hello from ts-mls") });
      alice.state = toBob.newState;
      expect(await bob.call({ op: "receive", message: b64(m.encode(m.mlsMessageEncoder, toBob.message)) })).toEqual({ kind: "application", text: "Hello from ts-mls" });

      const fromBob = m.decode(m.mlsMessageDecoder, unb64((await bob.call({ op: "send", text: "Hello from OpenMLS" })).message))!;
      const got = await m.processMessage({ context: alice.context, state: alice.state, message: fromBob as m.MlsFramedMessage });
      expect(got.kind).toBe("applicationMessage");
      expect(dec.decode((got as { message: Uint8Array }).message)).toBe("Hello from OpenMLS");
    } finally {
      bob.close();
    }
  });

  it("lets an OpenMLS group add a ts-mls member and talk both ways", async () => {
    const carol = new OpenMlsMember(id(3));
    const dave = await tsMember(id(4));
    try {
      await carol.call({ op: "create" });
      const added = await carol.call({ op: "add", key_package: b64(m.encode(m.keyPackageEncoder, dave.kp.publicPackage)) });
      const welcome = m.decode(m.mlsMessageDecoder, unb64(added.welcome))!;
      expect(welcome.wireformat).toBe(m.wireformats.mls_welcome);
      dave.state = await m.joinGroup({ context: dave.context, welcome: (welcome as m.MlsWelcomeMessage).welcome, keyPackage: dave.kp.publicPackage, privateKeys: dave.kp.privatePackage });
      expect((await carol.call({ op: "export", label: "HMP mailbox 2", length: 32 })).secret).toBe(await mailbox(dave.cs, dave.state));

      const fromCarol = m.decode(m.mlsMessageDecoder, unb64((await carol.call({ op: "send", text: "Привет из OpenMLS" })).message))!;
      const got = await m.processMessage({ context: dave.context, state: dave.state, message: fromCarol as m.MlsFramedMessage });
      dave.state = got.newState;
      expect(dec.decode((got as { message: Uint8Array }).message)).toBe("Привет из OpenMLS");

      const toCarol = await m.createApplicationMessage({ context: dave.context, state: dave.state, message: enc.encode("Ответ из ts-mls") });
      dave.state = toCarol.newState;
      expect(await carol.call({ op: "receive", message: b64(m.encode(m.mlsMessageEncoder, toCarol.message)) })).toEqual({ kind: "application", text: "Ответ из ts-mls" });
    } finally {
      carol.close();
    }
  });

  it("keeps working across commits: a ts-mls committer adds and removes, OpenMLS follows and is removed", async () => {
    const alice = await tsMember(id(5));
    const bob = new OpenMlsMember(id(6));
    const erin = await tsMember(id(7));
    try {
      alice.state = await m.createGroup({ context: alice.context, groupId: enc.encode("group-epochs"), keyPackage: alice.kp.publicPackage, privateKeyPackage: alice.kp.privatePackage });
      const bobKp = m.decode(m.keyPackageDecoder, unb64((await bob.call({ op: "keypackage" })).key_package))!;
      let c = await m.createCommit({ context: alice.context, state: alice.state, extraProposals: [await m.processKeyPackage({ context: alice.context, state: alice.state, keyPackage: bobKp })], ratchetTreeExtension: true });
      alice.state = c.newState;
      await bob.call({ op: "join", welcome: b64(m.encode(m.mlsMessageEncoder, c.welcome!)) });

      // Epoch 2: Erin (ts-mls) joins; Bob (OpenMLS) processes the commit.
      c = await m.createCommit({ context: alice.context, state: alice.state, extraProposals: [await m.processKeyPackage({ context: alice.context, state: alice.state, keyPackage: erin.kp.publicPackage })], ratchetTreeExtension: true });
      alice.state = c.newState;
      expect(await bob.call({ op: "receive", message: b64(m.encode(m.mlsMessageEncoder, c.commit)) })).toMatchObject({ kind: "commit", epoch: 2, removed: false });
      erin.state = await m.joinGroup({ context: erin.context, welcome: c.welcome!.welcome, keyPackage: erin.kp.publicPackage, privateKeys: erin.kp.privatePackage });
      expect((await bob.call({ op: "export", label: "HMP mailbox 2", length: 32 })).secret).toBe(await mailbox(erin.cs, erin.state));

      const fromBob = m.decode(m.mlsMessageDecoder, unb64((await bob.call({ op: "send", text: "Welcome, Erin" })).message))! as m.MlsFramedMessage;
      for (const who of [alice, erin]) {
        const r = await m.processMessage({ context: who.context, state: who.state!, message: fromBob });
        who.state = r.newState;
        expect(dec.decode((r as { message: Uint8Array }).message)).toBe("Welcome, Erin");
      }

      // Epoch 3: Alice removes Bob. OpenMLS sees that it was removed; Erin keeps talking with Alice.
      const bobLeaf = (await bob.call({ op: "state" })).members.indexOf(hex(id(6)));
      expect(bobLeaf).toBe(1);
      c = await m.createCommit({ context: alice.context, state: alice.state, extraProposals: [{ proposalType: m.defaultProposalTypes.remove, remove: { removed: 1 } }] });
      alice.state = c.newState;
      const seen = await bob.call({ op: "receive", message: b64(m.encode(m.mlsMessageEncoder, c.commit)) });
      expect(seen).toMatchObject({ kind: "commit", removed: true, active: false });
      const r = await m.processMessage({ context: erin.context, state: erin.state!, message: c.commit as m.MlsFramedMessage });
      erin.state = r.newState;
      expect(m.getGroupMembers(erin.state).length).toBe(2);
    } finally {
      bob.close();
    }
  });
});
