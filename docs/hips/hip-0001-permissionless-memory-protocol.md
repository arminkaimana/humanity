# HIP-0001: Permissionless memory protocol (HMP 2)

- Status: Draft
- Type: Protocol
- Created: 2026-11-30
- Requires: none
- Replaces: HMP 1 (`PROTOCOL.md`, Specification Sections 8–13, 49 and the parts of Sections 14, 37 and 48 that depend on a central publisher)

## 1. Summary

HUMANITY stops being a network that a publisher and a quorum of Witnesses operate, and becomes a protocol that people use directly. Every memory is an event signed by its author's own key. Anyone may relay, keep, verify or timestamp events without permission. Time is proven by Bitcoin through OpenTimestamps, not by a committee. There is no global chain, no governance body, no foundation and no legal agreement that the protocol needs in order to exist.

The normative text is [HMP-2.md](../specification/HMP-2.md). HMP 2 replaces HMP 1 completely; HMP 1 will not be maintained.

## 2. Decision

The project operator decided on 2026-11-30, after reviewing a written concept discussion (kept outside the repository), to follow the permissionless direction. In the operator's words (translated from Russian):

> The original concept: from a human (the creator) to humanity, from humanity (distributed storage) back to a human (the user) and back again, without foundations, with as few lawyers as possible. Only a small community to support and spread the idea. The model must be as simple as Bitcoin and not bound to laws and jurisdictions.

> Nobody will maintain HMP 1, because HMP 2 replaces it completely.

This HIP records that decision and the requirements it removes, as `AGENTS.md` requires for any removal or weakening of a specification requirement.

## 3. Motivation

HMP 1 made the archive verifiable, but it made publication depend on people: a publisher who orders blocks, four independent Witnesses who must be found, reviewed and admitted, a governance procedure, moderation operators, agreements and an organization to hold them together. On 2026-11-30 the preview network had produced no block, because none of these people existed yet. Every one of them was a point where the project could stop.

Bitcoin needs global consensus because money must not be spent twice. Memories have no such problem: two messages written at the same time in two countries do not conflict. Without that need, the only things that must be shared are rules for checking an event, ways to copy events, and an independent proof of time. Each of these can work without anyone's permission.

The aim is the one stated in Specification Section 2.2 from the start: the project is successful when its creators are no longer necessary. In HMP 2 the founder is one participant, holding no key that matters more than anyone else's.

## 4. What changes

| HMP 1 | HMP 2 |
| --- | --- |
| One publisher orders messages into blocks | Every author publishes their own signed events |
| A quorum of admitted Witnesses certifies each block | Anyone may attest to having observed, verified or kept an object; attestations are optional evidence |
| Governance epochs, transitions, seals, admission procedure | None. Protocol changes are HIPs, adopted by implementers and users individually |
| Genesis manifest and pinned genesis hash as the trust root | The protocol text and each event's own signature; no network-wide trust root |
| Global message sequence and block height | Sets of events; manifests describe copies |
| Daily anchor of certified blocks by the operator | Anyone timestamps any batch with OpenTimestamps |
| Central moderation with attestations in the archive | Each holder's own policy; voluntary signed filter lists |
| Suppression notices by authorized signers | Filter lists by anyone, applied by choice; retractions by authors |
| Withdrawal window on the operator's servers | Withdrawal window on the author's device, then author retractions |
| Witness candidacies, Guardian announcements, availability receipts (Section 49) | `peer_hint` and `attestation` events, published without enrollment |
| Sealed family messages in the public archive (Section 47) | Removed: private data never enters the public protocol |
| Required institutions, foundation, legal agreements | None required. Institutions are welcome as ordinary Guardians |

## 5. Requirements removed or weakened

Recorded with the operator's approval (Section 2):

- **Specification Sections 8–13** (single chain, blocks, publication and finality model, Witness configuration and requirements, governance epochs, publisher succession): replaced by HMP-2 Sections 3–9.
- **Section 14 and Section 48** (central moderation pipeline, moderation attestations, interim legal-only moderation of the archive): moderation is no longer a protocol function. The official clients and Relays keep content policies of their own (HMP-2 Sections 8 and 10.3).
- **Section 47** (sealed family messages in the archive): removed. Families keep private material in applications (HMP-2 Section 11). Lineage tags for public memories remain.
- **Section 49** (participant enrollment, Witness admission): removed. Participation needs no enrollment.
- **Non-negotiable principle 18** ("no permanent archival of rejected, unreviewed, or quarantined submissions"): the protocol cannot know what any holder reviewed. Replaced by: no participant is ever required to store or serve any event, and official infrastructure does not keep what its policy refuses.
- **Principle 25** (moderation authority under governance and succession rules): there is no moderation authority to govern. Replaced by: no key can make an event invalid, and filter lists have no authority.
- **Principle 28** (withdrawal window before permanent archival): kept in a different form, on the author's device (HMP-2 Section 10.2), followed by author retractions.
- **Principle 30** (independent institutions must hold copies): weakened from MUST to SHOULD. Institutions are invited as Guardians; the protocol does not depend on them.
- **Human tracks** that existed only to run HMP 1 (legal entity, foundation, Witness recruitment and agreements, moderation operators): no longer required. Counsel review of the official apps before store publication remains advisable.

Principles kept unchanged include: no cryptocurrency, token, NFT or speculation; no advertising or data sale; no engagement mechanics or popularity metrics; no founder master key; no hidden privileged access; no silent modification of history; no informed-consent-less publication; no claim of eternal storage; no permanent dependence on Cloudflare, GitHub or one blockchain; complete exportability; independent reconstructability; no fabricated content.

New principles introduced by HMP 2:

1. Anyone may create, relay, keep, verify and timestamp events without permission.
2. No central account is needed to use the protocol.
3. Private data never enters the public protocol and is never sent to strangers' devices.
4. Counts of keys, attestations or copies are never presented as trust or truth.
5. Claimed time is never presented as proven time.

## 6. Rationale for specific choices

- **Self-certifying events (identifier = hash, signature by the author).** Anyone with the bytes can verify them forever, without a server.
- **No global order.** It removes the publisher, the quorum and governance at once. The price is that no single canonical archive exists; manifests and set union give comparison and recovery instead (HMP-2 Section 9.5).
- **OpenTimestamps for time.** A free, existing, widely verified commitment to Bitcoin gives a proof of time that no participant controls, without a token or fees for users. If Bitcoin ever fails, other timestamping methods can be added by a new HIP; events stay valid.
- **Proof of work against spam.** It needs no accounts, identity or money and costs a phone a few seconds. It is per event, not transferable and not rewarded, so it creates no currency.
- **Witness as a function.** Attestations add evidence. Making them optional and non-authoritative removes the need to find and govern trustworthy people before anything can be published.
- **Removal of sealed messages from the archive.** Encrypted personal content in a permanent public archive is personal data under some laws and becomes readable if the cipher breaks. Keeping private data out of the protocol entirely is simpler and safer. The sealed message work in HMP 1 can be reused by the apps for private family spaces.
- **Text only.** Text keeps the archive small enough for phones and avoids most risks of images and files.
- **Fresh keys for anonymous memories.** Without them, one key would link all of a person's anonymous memories.

## 7. Compatibility and retirement of HMP 1

- The preview network `humanity-preview-2` never certified a block: on 2026-11-30 its head was height 0. No real message exists in any HMP 1 network, so no migration is needed.
- HMP 1 code, documents and vectors stay in the repository history. They will be removed from the working tree as HMP 2 implementations replace them, and the last HMP 1 commit will be tagged so that it remains reproducible.
- The preview deployment at humanmemoryprotocol.org continues to run HMP 1 until an HMP 2 Relay replaces it. Its Witness and enrollment features are superseded and will not be developed further.
- The preview network's four Witness keys and publisher key become useless with HMP 1. The operator should destroy them after the HMP 2 Relay is live and record the destruction.

## 8. What can be reused

The HMP 1 implementation is not thrown away. These parts carry over with small changes:

- Canonical JSON, strict Ed25519, domain separation, key identifiers, Merkle trees and inclusion proofs, text rules, lineage tags.
- The Python verifier and the vector-generation pipeline.
- Archive export, offline reader, archive verification structure.
- Guardian synchronization (peers, local sources, verification before storage), the CLI, Docker packaging.
- OpenTimestamps integration.
- The Cloudflare Worker, D1 and R2 storage as the first Relay; the website as the first client.
- Rate limiting with daily keyed hashes, the privacy rules for IP addresses.

## 9. Applications (non-normative direction)

The protocol is deliberately small. People will meet it through applications that are useful on their own, of which the protocol is one part. The direction agreed with the operator, to be specified in later HIPs and product documents:

- **One local-first app for mobile and desktop.** Personal memory first: notes, voice notes, saved material through the system share menu, search, export. It works with no account and with no other users.
- **Device-to-device transfer and sync** on a local network, without a central server.
- **Family spaces and letters to the future** kept on the family's devices and services they choose, outside HMP.
- **Humanity Archive:** reading and writing public memories through HMP 2, with the publishing safeguards of HMP-2 Section 10.2.
- **Guardian built in,** opt-in, with a storage limit the person chooses (for example 10 MB to 5 GB), Wi-Fi and charging conditions, and segments chosen for rarity.
- **Local AI access** through a local MCP server with scoped, revocable permissions and no ability to publish.
- **Messaging later, and only on an existing audited protocol** (for example MLS, Matrix or Nostr), never a new cryptographic design.

## 10. Roadmap

1. This HIP and HMP-2 draft (done in Draft 1).
2. Test vectors for every rule, generated by TypeScript and reproduced by Python (done: `tests/protocol-vectors/v2/`).
3. `packages/protocol` v2: events, kinds, proof of work, segments, manifests, timestamps, archive verification. Python verifier v2 (done: `packages/protocol/src/v2`, `verifiers/python/hmp2_verify.py`).
4. Humanity Node v2: one program with Relay and Guardian modes (full and partial), set comparison, OpenTimestamps batching, export. Docker image. (Done except the Docker image and the official relay deployment: `packages/core/src/hmp2`, `packages/server/src/relay.ts`, `humanity node` commands, guide in `docs/operations/HMP2_NODE.md`.)
5. First Relay on the existing Cloudflare deployment; website switched to HMP 2 with on-device keys and the publishing safeguards. (Done on the test network `humanity-preview-3`; the public network awaits the operator's decision.)
6. Removal of HMP 1 code and documents; tag of the last HMP 1 commit; rewrite of the specification, README, architecture, threat model, privacy and Genesis Test documents for HMP 2. (Done: tag `hmp1-final`; the Genesis Test became the Independence Test.)
7. Local-first app with built-in Guardian.
8. Independence test: the original domain, Cloudflare account, repository and founder disappear; independent people keep publishing, relaying and recovering.

## 11. Open questions

- Whether to carry HMP 2 events inside Nostr events for transport and discovery, in addition to HTTP Relays.
- Set reconciliation more efficient than identifier lists for large archives (range-based reconciliation).
- Proof of storage for partial Guardians beyond random spot checks.
- Erasure coding of segments for very large archives.
- A recommended minimum difficulty that is fair to low-end phones and still slows spam.
- Pre-committed recovery keys that a thief cannot override.
- The future format for private and family data, as a separate protocol.

## 12. Security and privacy

See HMP-2 Section 12. The largest new risks are spam (permissionless publishing), Sybil attestations and the absence of a single complete archive; the largest risks removed are capture of the publisher or the Witness quorum, dependence on recruiting trusted people, and private data in a permanent archive.
