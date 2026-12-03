# HUMANITY

## Memory Beyond Time

### Master Specification

**Version:** 2.0\
**Status:** Draft — authoritative for work in this repository\
**Protocol:** Humanity Memory Protocol version 2 — [HMP-2.md](HMP-2.md) (normative)\
**Decision record:** [HIP-0001](../hips/hip-0001-permissionless-memory-protocol.md)\
**Long-term preservation horizon:** 1,000+ years as an aspiration, not a guarantee

## Document conventions

- The key words MUST, MUST NOT, SHOULD, SHOULD NOT and MAY are to be interpreted as described in RFC 2119 and RFC 8174 when written in capitals.
- This document states the mission, the principles and the requirements for clients, nodes and the official deployment. The protocol itself is defined only in [HMP-2.md](HMP-2.md); where the two overlap, HMP-2.md governs the protocol and this document governs everything built on it.
- Version 2.0 replaces version 1.3, which defined HMP 1. Version 1.3 is preserved at the git tag `hmp1-final`. Every requirement removed or weakened by the replacement is listed in HIP-0001 Section 5 and was approved by the project operator on 2026-11-30.
- The change history is kept in [CHANGELOG.md](CHANGELOG.md).
- Everything in this repository is written in English. User-facing translations live in clearly labeled locale directories.

---

# 1. Directive

Build and maintain the technological foundation of an open, permissionless, independently verifiable archive of human memory, which lets people living today speak to generations that do not yet exist.

The objective is not a social network, a cryptocurrency, an NFT marketplace or a company. It is a protocol that anyone can use without permission, and tools useful enough that people use it.

The system must survive the disappearance of its original developers, founder, infrastructure providers, domains, repositories and organizations. Every decision is evaluated against this objective. Do not trade long-term independence for short-term convenience.

# 2. Philosophy

## 2.1 Names

Project: HUMANITY. Protocol: Humanity Memory Protocol (HMP). People who keep copies: Guardians. People who pass memories on: Relays. A key that attests to having seen or checked an object: a Witness (a function, not a position).

## 2.2 Mission

Preserve the voice of humanity for future generations, regardless of time, borders, political systems, technological change or the fate of the project's creators.

Every human being should have the opportunity not only to leave a memory, but also to become a keeper of humanity's collective memory, regardless of wealth, location, technical knowledge or the device they own.

No individual, including the founder, may possess the unilateral ability to erase the collective memory of humanity.

The project is architecturally successful when its creators are no longer necessary for its continued existence.

We do not promise eternity. We create the conditions under which each generation can preserve and pass on what the previous one left.

## 2.3 Motto

Built by us. Belonging to humanity. Designed to outlive us.

## 2.4 Core statement

A network built not for money, but for memory.

## 2.5 The closed loop

From a human, to humanity, back to a human. A person writes and signs a memory on their own device; many unrelated people keep and pass it on; any person, now or in the future, can read and verify it without asking anyone.

## 2.6 Foundational principle

HUMANITY is not a social network connecting people across distances. It is a communication network connecting people across time.

# 3. Non-negotiable principles

No implementation may violate these.

1. No cryptocurrency wallet, token, NFT or speculative mechanism is required or offered.
2. No advertising-based model, no sale of personal data.
3. No mandatory subscription for basic participation.
4. No engagement-maximizing feeds, follower counts, likes, popularity competitions or public reputation scores for authors.
5. No owner of the network: no founder-controlled master key, no hidden privileged access, no key that can make an event invalid.
6. Anyone MAY create, relay, keep, verify and timestamp public memories without permission.
7. No central account is required to use the protocol.
8. No permanent dependence on Cloudflare, GitHub, any single blockchain, any single domain or any single operator.
9. No undocumented or proprietary data format. Archives are plain files any program can read.
10. No silent modification of published records: events are immutable; withholding is visible and explained.
11. No irreversible publication without explicit, informed consent and a withdrawal window on the author's device.
12. No participant is ever required to store or serve any event; official infrastructure does not keep what its policy refuses.
13. Private data never enters the public archive and is never sent to strangers' devices, except sealed letters ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md)), which enter only end-to-end encrypted, without recipient identifiers, and only with the writer's informed consent. HMP is the project's only protocol.
14. A count of keys, attestations or copies is never presented as truth or trust.
15. A claimed date is never presented as proof of time.
16. No fabricated, impersonated or synthetic memories presented as real human contributions, including in demonstrations and launch content; test content is clearly marked as test content on test networks.
17. No fictional statistics presented as real.
18. No claim of guaranteed eternal storage.
19. Every critical component is independently verifiable, by at least two independent implementations of the protocol rules.
20. The complete public archive held by any node MUST be exportable without anyone's permission.
21. Open-source software alone is never presented as proof of decentralization.
22. Independent cultural and archival institutions SHOULD be invited to keep copies; the archive MUST NOT depend on them.

# 4. Scope of version 2.0

## 4.1 Implemented

- HMP 2 events of ten kinds, including sealed letters (HMP-2 Section 4.8, [HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md); opened in TypeScript and independently in Rust, `verifiers/rust`) and the transient messaging kinds that carry MLS and are never archived (HMP-2 Sections 3.7, 4.9, 4.10, [HIP-0003](../hips/hip-0003-messaging-over-hmp.md), Draft), proof of work, author chains, segments, manifests, timestamp commitments, archives ([HMP-2.md](HMP-2.md)), in TypeScript and in an independent Python verifier, with shared test vectors.
- A node with Relay and Guardian modes (`humanity node`), on Node.js with SQLite, in Docker, and as a relay on Cloudflare Workers with D1.
- The `humanity` command: write, hold, publish, retract and rotate keys; run nodes; export, import and verify archives.
- The official deployment at humanmemoryprotocol.org: the website and the relay of the network `humanity` on Cloudflare Workers ([DEPLOYMENT.md](../operations/DEPLOYMENT.md)).
- The app for iOS and Android (`apps/mobile`, Section 9): chats over MLS with bots, files and several devices per person (`packages/messenger`), notes in the person's own cloud, sealed letters, public memories and a built-in Guardian.

## 4.2 Not in this version

- Apps for computers (Section 9).
- Family data formats, Era Context release format, proof of storage, set reconciliation beyond identifier lists, erasure coding (future HIPs).

# 5. Protocol

[HMP-2.md](HMP-2.md) is the only protocol definition. Changes follow the HIP process ([docs/hips](../hips/README.md)). Every rule needs test vectors in `tests/protocol-vectors/v2/` that pass in the TypeScript implementation and in the Python verifier. Protocol code MUST NOT use platform-specific APIs and MUST NOT invent cryptographic primitives.

# 6. Clients

Requirements for every client this repository ships (the website, the CLI, future apps). They implement HMP-2 Section 10 and add the following.

## 6.1 Design

The interface is restrained and timeless: a museum, a library, a time capsule, a quiet place. It never looks like a trading platform, a Web3 dashboard, a social network or a game: no neon, no gamification, no distracting animation. Palette: deep space black #080C12, archive blue #172333, warm ivory #F4F0E8, muted gold #C4A76D, slate gray #8290A0. Light and dark themes. System fonts or locally hosted, openly licensed fonts; no external font services.

## 6.2 Homepage

Primary heading: "Leave something for those who have not yet been born." Secondary heading: "A decentralized archive of human memory, designed to outlive its creators." Primary action: "Write to the Future". Secondary action: "Explore Humanity". Further sections explain how the protocol works, show recently received memories and say which network the page serves. Every figure shown comes from verified records; no fictional statistics.

## 6.3 Writing and publishing

1. Keys are created on the device. By default each memory uses a new key that is not kept; the author may instead download a new key or use an existing key file, after being told that memories signed with one key can be linked.
2. Before signing, the client shows every field that will become public, including the author key and the stated time, and obtains four explicit confirmations: publication is public and copies may persist; retraction cannot force anyone and nothing guarantees eternal storage; the stated date is not proof; the text contains nothing about others without consent and nothing illegal.
3. Proof of work is computed without freezing the interface, at least at the relay's announced minimum.
4. The signed event is held on the device for 24 hours. During the hold the author can delete it, and it never existed elsewhere. Publishing earlier requires a separate, explicit confirmation.
5. Relay refusals are explained in plain words; network failures leave the event held.
6. The website never stores secret keys.

## 6.4 Reading

Every event is verified on the reader's device before it is shown. Claimed, observed and proven time are shown separately. Withheld events are explained with the reason and the note that other holders decide for themselves. Content is rendered as text only.

## 6.5 Languages and accessibility

The website ships in English, Russian and Spanish with identical keys and placeholders, and meets WCAG 2.2 AA: keyboard operation, visible focus, labels, sufficient contrast, right-to-left text.

## 6.6 Performance

The JavaScript and CSS needed for the first load of the homepage and of the writing page stay under 200 KiB gzipped.

# 7. Nodes

Relays and Guardians implement HMP-2 Sections 8 and 9. The node software in this repository additionally:

1. Runs without Cloudflare: Node.js with SQLite, and Docker.
2. Publishes its policy at `/v2/info` and applies only what it publishes.
3. Never stores IP addresses; rate limits use a daily keyed hash.
4. Verifies every event before storing or serving it, and never alters an event.
5. Exports what it holds as an HMP 2 archive, with tombstones instead of content for anything it withholds.
6. Caches event responses briefly, because events can be withheld later.
7. Submits timestamp commitments to OpenTimestamps only when its operator enables it.

# 8. The official deployment

humanmemoryprotocol.org serves the website and one relay from Cloudflare Workers with D1. It is a convenience, never a dependency.

1. The network it serves is configured explicitly; test networks are labeled as such on every page.
2. The relay applies the legal-only content check of [moderation policy 2.0](../moderation/POLICY-2.0.md), fails closed, and stores nothing it refuses.
3. Starting the public network, changing the relay policy and enabling timestamp submission are operator decisions.
4. Infrastructure cost stays within the operator's budget; no paid service is added without operator authorization.

# 9. Applications (planned)

One application for phones and computers, useful with no other users: notes kept encrypted in the person's own cloud through the phone's own mechanisms (iCloud on Apple devices, the phone's Google backup on Android) so that losing a device loses nothing, saving from the system share menu, sealed letters to the future carried by HMP ([HIP-0002](../hips/hip-0002-sealed-letters-and-durable-personal-data.md)), a note turned into a letter or part of one, device-to-device transfer, export, and a messenger with bots for developers. Requirements:

1. Using the app never depends on contributing storage.
2. The built-in Guardian is opt-in, with a storage limit the person chooses (for example 10 MB to 5 GB), Wi-Fi and charging conditions by default, and segment choice that favors rare segments.
3. Private content is never turned into HMP events and never sent to strangers' devices, except sealed letters under HIP-0002, with the writer's explicit confirmation. Notes are encrypted on the device before they reach the person's cloud.
4. AI integrations (for example a local MCP server) receive scoped, revocable access and can never publish.
5. Messaging is required, with bots for developers. It uses an existing audited protocol and no new cryptographic design; it is MLS (RFC 9420) carried over HMP Relays as short-lived events that never enter the permanent archive (HIP-0002 Section 9, decided by the operator on 2026-12-01).
6. Store versions apply the filtering, reporting and blocking the stores require; the protocol stays open.

# 10. Security

See [THREAT_MODEL.md](../../THREAT_MODEL.md) and [SECURITY.md](../../SECURITY.md). Secrets are never committed. The website uses a strict Content Security Policy. Releases will be signed and reproducible before the public network starts. The public network starts only with composite post-quantum event signatures (HMP-2 Section 1.3) and a post-quantum MLS cipher suite for conversations ([HIP-0004](../hips/hip-0004-post-quantum-signatures-and-messaging.md)).

# 11. Privacy

See [PRIVACY.md](../../PRIVACY.md). Clients collect nothing beyond what the author chooses to publish; nodes keep no network addresses; nothing personal is written to Bitcoin.

# 12. Testing and honesty

1. Protocol rules: vectors that pass in two independent implementations; deterministic generation checked in CI.
2. Nodes: end-to-end tests over real HTTP covering relaying, policy refusals, withholding, partial copies, manifests, export, independent verification and recovery.
3. Website: tested in a browser against a real relay before deployment.
4. Failing tests are never hidden. Functionality is described as implemented, simulated, verified in production or pending human action, and never claimed without evidence.

# 13. Independence

The [Independence Test](../../INDEPENDENCE_TEST.md) checks that independent people can recover, serve, publish, retract, timestamp, read and change HUMANITY without the original infrastructure or the founder.

# 14. Change process

The protocol changes through HIPs. This document changes through reviewed commits that update [CHANGELOG.md](CHANGELOG.md). Requirements may be strengthened freely; removing or weakening one needs the project operator's explicit approval, recorded in the changelog.
