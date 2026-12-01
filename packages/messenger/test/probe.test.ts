import { expect, it } from "vitest";
import * as m from "ts-mls";
import { mlsSuite } from "../src/crypto";

it("runs MLS without WebCrypto, as on Hermes", async () => {
  const subtle = globalThis.crypto.subtle;
  Object.defineProperty(globalThis.crypto, "subtle", { value: undefined, configurable: true });
  try {
    const impl = await mlsSuite();
    const context = { cipherSuite: impl, authService: m.unsafeTestingAuthenticationService };
    const cred = (s: string) => ({ credentialType: m.defaultCredentialTypes.basic, identity: new TextEncoder().encode(s) });
    const alice = await m.generateKeyPackage({ credential: cred("alice"), cipherSuite: impl });
    const bob = await m.generateKeyPackage({ credential: cred("bob"), cipherSuite: impl });
    let a = await m.createGroup({ context, groupId: new TextEncoder().encode("g"), keyPackage: alice.publicPackage, privateKeyPackage: alice.privatePackage });
    const add = await m.processKeyPackage({ context, state: a, keyPackage: bob.publicPackage });
    const c = await m.createCommit({ context, state: a, extraProposals: [add], ratchetTreeExtension: true });
    a = c.newState;
    const b = await m.joinGroup({ context, welcome: c.welcome!.welcome, keyPackage: bob.publicPackage, privateKeys: bob.privatePackage });
    const msg = await m.createApplicationMessage({ context, state: a, message: new TextEncoder().encode("hi") });
    const r = await m.processMessage({ context, state: b, message: msg.message });
    expect(r.kind).toBe("applicationMessage");
    expect(new TextDecoder().decode((r as { message: Uint8Array }).message)).toBe("hi");
  } finally {
    Object.defineProperty(globalThis.crypto, "subtle", { value: subtle, configurable: true });
  }
});

it("interoperates with ts-mls's WebCrypto implementation of the same suite", async () => {
  const ours = await mlsSuite();
  const standard = await m.getCiphersuiteImpl("MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519");
  const cred = (s: string) => ({ credentialType: m.defaultCredentialTypes.basic, identity: new TextEncoder().encode(s) });
  for (const [aliceCs, bobCs] of [
    [standard, ours],
    [ours, standard],
  ]) {
    const ctxA = { cipherSuite: aliceCs!, authService: m.unsafeTestingAuthenticationService };
    const ctxB = { cipherSuite: bobCs!, authService: m.unsafeTestingAuthenticationService };
    const alice = await m.generateKeyPackage({ credential: cred("alice"), cipherSuite: aliceCs! });
    const bob = await m.generateKeyPackage({ credential: cred("bob"), cipherSuite: bobCs! });
    let a = await m.createGroup({ context: ctxA, groupId: new TextEncoder().encode("g"), keyPackage: alice.publicPackage, privateKeyPackage: alice.privatePackage });
    const c = await m.createCommit({ context: ctxA, state: a, extraProposals: [await m.processKeyPackage({ context: ctxA, state: a, keyPackage: bob.publicPackage })], ratchetTreeExtension: true });
    a = c.newState;
    let b = await m.joinGroup({ context: ctxB, welcome: c.welcome!.welcome, keyPackage: bob.publicPackage, privateKeys: bob.privatePackage });
    const fromBob = await m.createApplicationMessage({ context: ctxB, state: b, message: new TextEncoder().encode("ok") });
    b = fromBob.newState;
    const r = await m.processMessage({ context: ctxA, state: a, message: fromBob.message });
    expect(new TextDecoder().decode((r as { message: Uint8Array }).message)).toBe("ok");
  }
});
