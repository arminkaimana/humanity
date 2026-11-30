# Humanity Memory Protocol

The protocol is defined in one place: **[docs/specification/HMP-2.md](docs/specification/HMP-2.md)** (HMP version 2).

- Why HMP 2 replaced HMP 1: [docs/hips/hip-0001-permissionless-memory-protocol.md](docs/hips/hip-0001-permissionless-memory-protocol.md).
- Reference implementation: `packages/protocol` (TypeScript). Independent verifier: `verifiers/python/hmp2_verify.py`. Both reproduce `tests/protocol-vectors/v2/`.
- HMP 1 (single publisher, Witness quorum, governance epochs) was retired on 2026-11-30. Its definition, code and vectors are preserved at the git tag `hmp1-final`. No HMP 1 network ever certified a block.
