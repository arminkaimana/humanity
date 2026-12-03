# MLS interoperability member (OpenMLS)

One OpenMLS member (openmls 0.8.3 with RustCrypto), driven by JSON lines on stdin. `packages/messenger/test/interop.test.ts` uses it to check that the app's MLS implementation (ts-mls with the pure implementations in `packages/messenger/src/crypto.ts`, here with classical suite 3 because OpenMLS 0.8.3 has no ML-DSA suite) and OpenMLS, an independently written implementation, understand each other ([HIP-0003](../../docs/hips/hip-0003-messaging-over-hmp.md) Section 8):

- a ts-mls group adds an OpenMLS member, and the other way round;
- application messages in both directions;
- commits that add and remove members, processed by the other implementation;
- the same `HMP mailbox 2` exporter secret on both sides (HMP-2 Section 4.10).

```bash
cargo build --release --locked
pnpm vitest run packages/messenger/test/interop.test.ts
```

Without the binary the test is skipped locally; CI builds it and requires it. This program is test tooling and is never shipped.
