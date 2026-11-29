# ADR 0005: Consolidated package layout

Status: Accepted (2026-11-29)

## Context
Specification Section 7 recommends separate packages for protocol, cryptography, schemas, verifier, governance and more.

## Decision
Cryptography, schemas, governance and verification live inside `packages/protocol`, because splitting them would make it easy to create diverging definitions. Application services live in `packages/core`, the HTTP layer in `packages/server`, and the reference deployment inside `tools/humanity-cli` so that one bundled file can run a publisher, Witness or Guardian. The admin UI is a route of `apps/web` rather than a separate app.

## Consequences
Fewer packages and one authoritative protocol definition. The recommended structure remains a guide for future splits when they reduce risk.
