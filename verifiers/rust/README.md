# HMP 2 letter opener (Rust)

A second, independent implementation of opening sealed letters (HMP-2.md Section 4.8, HIP-0002). It was written from the specification and shares no code with the TypeScript implementation in `packages/protocol`:

| Part | Here | TypeScript |
| --- | --- | --- |
| X-Wing | RustCrypto `x-wing` | `@noble/post-quantum` |
| XChaCha20-Poly1305, HKDF-SHA256 | RustCrypto `chacha20poly1305`, `hkdf` | `@noble/ciphers`, `@noble/hashes` |
| drand time lock | tlock-rs (`tlock_age`) | tlock-js |

No cryptographic primitive is defined here. The Python verifier next door checks everything else about letters with the standard library only.

## Run

From the repository root:

```
cargo build --release --locked --manifest-path verifiers/rust/Cargo.toml

# Reproduce the letter vectors: codes, key schedule, opening and refusals.
verifiers/rust/target/release/hmp2-letters vectors tests/protocol-vectors/v2

# Open one letter: the signed event, the network, the recipient's key or letter code,
# and either the time key the writer kept or the drand quicknet signature of the letter's round.
verifiers/rust/target/release/hmp2-letters open letter.json --network humanity --code XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX --signature HEX
```

The signature of a quicknet round can be read from any drand relay, for example `https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/ROUND`. This program makes no network connections itself.
