# Humanity Improvement Proposals (HIPs)

A HIP proposes a change to the Humanity Memory Protocol, to the requirements for clients and nodes, or to how the community works. HIPs are how HUMANITY changes without an owner.

## Principles

- **Anyone may write a HIP.** No membership, account, invitation or approval is needed.
- **Nobody can impose a HIP.** A HIP becomes real only when independent implementers implement it and people choose to run that software. There is no vote that binds anyone.
- **This repository is a convenience, not an authority.** A HIP published anywhere is a HIP. Copies of this directory are as valid as the original.
- **Compatibility is explicit.** A HIP that changes formats or verification rules defines a new protocol version or new separators, and says what happens to existing objects (they keep their bytes and meaning forever).

## Format

A HIP is a Markdown file named `hip-NNNN-short-title.md` with:

```
# HIP-NNNN: Title

- Status: Draft | Proposed | Final | Withdrawn | Rejected
- Type: Protocol | Client | Process
- Created: YYYY-MM-DD
- Requires: HIP numbers or none
- Replaces: HIP numbers or none
```

followed by: Summary, Motivation, Specification (or a link to the normative text), Rationale, Compatibility, Security and privacy, Test vectors (for Protocol HIPs: none is Final without vectors that pass in at least two independent implementations), and Open questions.

## Statuses

| Status | Meaning |
| --- | --- |
| Draft | Being written; may change completely |
| Proposed | Complete and open for review and implementation |
| Final | Implemented in at least two independent implementations with passing test vectors |
| Withdrawn | Abandoned by its authors |
| Rejected | Recorded here as not adopted by the implementers of this repository; others may still adopt it |

## Numbers

Take the next free number in this directory. If two HIPs collide elsewhere, the later one is renumbered when it is copied here.

## Index

| HIP | Title | Type | Status |
| --- | --- | --- | --- |
| [0001](hip-0001-permissionless-memory-protocol.md) | Permissionless memory protocol (HMP 2) | Protocol | Draft |
| [0002](hip-0002-sealed-letters-and-durable-personal-data.md) | Sealed letters in HMP and durable personal data | Protocol and Client | Proposed |
| [0003](hip-0003-messaging-over-hmp.md) | Messaging over HMP (MLS, transient events) | Protocol and Client | Draft |
| [0004](hip-0004-post-quantum-signatures-and-messaging.md) | Post-quantum signatures and messaging before the first public event | Protocol and Client | Draft (signatures and messaging implemented) |
