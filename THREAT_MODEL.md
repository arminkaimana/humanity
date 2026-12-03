# Threat Model

**Status:** Draft for HMP 2, 2026-11-30. The protocol-level table is normative in [HMP-2.md](docs/specification/HMP-2.md) Section 12; this document adds the deployment, client and human threats. Mitigations marked *implemented* are covered by tests; nothing has been audited. The HMP 1 threat model is preserved at tag `hmp1-final`.

## 1. Assets

| Asset | Why it matters |
| --- | --- |
| Authenticity of memories | Readers must know a memory is exactly what a key signed |
| Availability of copies | The archive exists only as long as someone keeps it |
| Authors' safety and privacy | Memories are public forever; authors must understand that and stay unlinkable if they wish |
| Honest time | Claims about when something was written must not be confused with proof |
| Freedom to participate | Anyone may write, relay and keep without permission |
| Integrity of software | Users run code that creates keys and signs |

## 2. Adversaries

Spammers and automated publishers; people who want a memory erased or a narrative changed; operators of relays or Guardians who lie about what they hold; network observers; thieves of author keys; attackers of the website or of release channels; legal or political pressure on any one operator; time.

## 3. Threats

| # | Threat | Mitigations | State | Residual risk |
| --- | --- | --- | --- | --- |
| T1 | Forged or altered memory | Identifier = hash of the event; composite ML-DSA-65 + Ed25519 signature, valid only if both components verify (HIP-0004); canonical JSON; three independent verifiers | Implemented | None known while SHA-256 and either ML-DSA-65 or Ed25519 hold |
| T2 | Spam, mass AI-generated publishing | Proof of work per event; relay minimum difficulty, daily limit per client, clock-skew limit; filter lists | Implemented | Computation can be bought; holders filter |
| T3 | Illegal or harmful content | Each holder's policy; official relay's legal-only content check (fails closed); filter lists; tombstones | Implemented (official relay) | No one can erase every copy |
| T4 | Erasure by pressure on one operator | Any number of relays and Guardians; archives as plain files; export and import | Implemented | Requires that independent people keep copies |
| T5 | Relay or Guardian lies about holding data | `holds` attestations are claims only; manifests with identifier lists; peers compare lists; recovery exercises | Partially (no proof of storage) | A dishonest holder can waste others' time |
| T6 | Sybil attestations used as "trust" | Counts are never presented as trust; readers choose keys | Implemented (by design) | Readers may still be misled by third-party interfaces |
| T7 | False dates | Claimed, observed and proven time are shown separately; OpenTimestamps commitments | Implemented (calendar submission off by default) | Events not yet timestamped have no proven time |
| T8 | Author key theft | Fresh key per anonymous memory by default; compromise rotations; events after compromise flagged | Implemented | A thief can sign as the author until the rotation is seen |
| T9 | Author key loss | Key files downloadable; prepared rotations | Partially | A lost key cannot retract |
| T10 | Linking an author's memories | Fresh key per memory by default; `prev` optional; the website never stores secret keys | Implemented | Style and metadata may still link texts |
| T11 | Accidental publication | Full preview; four explicit confirmations; 24-hour hold on the device; delete withdraws completely | Implemented | After publication, copies may persist |
| T12 | Malicious website or relay code | Open source; verification of every event in the browser; the protocol works with any client | Partially (no signed releases yet) | Users of a compromised site may sign what they did not intend |
| T13 | Stale caches serving withheld events | Short cache lifetime for event responses | Implemented | Up to one minute of staleness at a cache |
| T14 | Metadata at relays | No IP addresses stored; daily keyed hash for rate limits; any transport including Tor | Implemented | A relay sees the connection it receives |
| T15 | Dependence on Cloudflare, GitHub, one domain | Node runs anywhere (Node.js + SQLite, Docker); website is optional; Independence Test | Implemented except the test | Until independent relays exist, the network is the official deployment |
| T16 | Cryptographic obsolescence | Versioned separators; re-timestamping of old commitments under new algorithms (future HIP) | Designed | Old signatures lose meaning if broken before re-timestamping |
| T17 | Private data in the public archive | Protocol carries public memories only; clients never turn private content into events; content check refuses personal text on the official relay | Implemented | Authors can still write personal data about themselves |

## 4. Out of scope

Guaranteed eternal storage; proving who an author is; forcing anyone to delete or keep anything; protecting a device that is already compromised.

## 5. Review

Review this document whenever HMP-2.md, the relay policy or the website's publishing flow changes, and before the public network starts.
