# HMP 2 letter opener and signature checker (Rust)

An independent implementation of opening sealed letters (HMP-2.md Section 4.8, HIP-0002) and of checking composite ML-DSA-65 + Ed25519 signatures (Section 1.3, HIP-0004, RFC 10073). It was written from the specification and shares no code with the TypeScript implementation in `packages/protocol`:

| Part | Here | TypeScript |
| --- | --- | --- |
| X-Wing | RustCrypto `x-wing` | `@noble/post-quantum` |
| XChaCha20-Poly1305, HKDF-SHA256 | RustCrypto `chacha20poly1305`, `hkdf` | `@noble/ciphers`, `@noble/hashes` |
| drand time lock | tlock-rs (`tlock_age`) | tlock-js |
| ML-DSA-65 | RustCrypto `ml-dsa` | `@noble/post-quantum` |
| Ed25519 | `ed25519-dalek` (`verify_strict`) | `@noble/curves` |

No cryptographic primitive is defined here. The Python verifier next door checks everything else about letters with the standard library only.

## Run

From the repository root:

```
cargo build --release --locked --manifest-path verifiers/rust/Cargo.toml

# Reproduce the signature vectors (composite.json: key derivation, valid and invalid signatures)
# and the letter vectors: codes, key schedule, opening and refusals.
verifiers/rust/target/release/hmp2-letters vectors tests/protocol-vectors/v2

# Open one letter: the signed event, the network, the recipient's key or letter code,
# and either the time key the writer kept or the drand quicknet signature of the letter's round.
verifiers/rust/target/release/hmp2-letters open letter.json --network humanity --code XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX --signature HEX
```

The signature of a quicknet round can be read from any drand relay, for example `https://api.drand.sh/52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971/public/ROUND`. This program makes no network connections itself.
