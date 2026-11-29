# Threat Model

**Status:** Draft, Milestone 0. Required before production deployment (Specification Section 19). This document is reviewed again at every milestone and after any change to `PROTOCOL.md`.

**Scope of this version:** the Humanity Memory Protocol (HMP) version 1 as defined in [PROTOCOL.md](PROTOCOL.md), the planned reference deployment (Cloudflare and the Cloudflare-independent Docker deployment), Witness and Guardian nodes, the offline Humanity Reader, the moderation pipeline, and the human processes around keys and governance.

Nothing in this document describes implemented or tested behavior unless it says so. At Milestone 0, every mitigation below is a design requirement, not a verified property.

---

## 1. How to read this document

Each threat has:

- **Asset** — what is at risk.
- **Adversary** — who might attack it, and with what capability.
- **Attack** — what they do.
- **Impact** — what goes wrong if they succeed.
- **Mitigations** — concrete mechanisms, referenced to `PROTOCOL.md` (cited as "P§n") and the specification (cited as "S§n").
- **Residual risk** — what remains after the mitigations.

Threat identifiers (`T-01`, ...) are stable and may be referenced from tests, issues and audit reports. A threat is never renumbered; a retired threat is marked as retired.

---

## 2. Assets

| ID | Asset | Why it matters |
| -- | ----- | -------------- |
| A1 | Finalized history (block headers, entry digests, certificates, governance transitions) | The permanent, verifiable record. Must never change silently. |
| A2 | Message content bytes | What future readers actually read. May be suppressed by holders, but history must stay verifiable without it. |
| A3 | Genesis hash | The trust root (P§7.2). Everything else is verified relative to it. |
| A4 | Publisher, Witness, moderation operator, suppression signer, curator, context editor and partner approver secret keys | Authority to extend or annotate history. |
| A5 | Operational data (submissions, receipt secrets, moderation notes, reports, abuse identifiers) | Private, temporary, never archived (S§20). |
| A6 | Author privacy (anonymity, location, linkability) | Authors are anonymous by default. |
| A7 | Family secrets and author private keys | Held only by authors and families; the operator never sees them (S§34, S§35). |
| A8 | Availability of complete copies | The primary preservation KPI (S§21). |
| A9 | Moderation integrity and neutrality | Decides what enters the memory of humanity (S§37). |
| A10 | Reader and verifier software, and their supply chain | Future readers depend on it to read and to check. |
| A11 | Reviewer wellbeing | Human reviewers are exposed to harmful content (S§37.7). |

---

## 3. Trust assumptions

The security properties in this document hold only under these assumptions. Breaking an assumption is itself listed as a residual risk where relevant.

1. **Witness fault bound.** With 4 Witnesses and a quorum of 3 (S§9.1), any two quorums share at least 2 Witnesses, so at least one honest Witness is in every intersection **if at most one Witness is faulty** (malicious, compromised, or equivocating). With two or more faulty Witnesses, conflicting certified blocks at the same height become possible. This is a witnessed single-publisher ledger, not a Byzantine fault-tolerant consensus protocol.
2. **Witness independence.** Witnesses are operated by different people or organizations, with separate keys, separate administrative credentials, and preferably separate infrastructure providers and jurisdictions (S§9.1, H1 in S§44.2). Four servers run by one operator count as one Witness for this analysis.
3. **Genesis hash pinning.** Clients and verifiers obtain the genesis hash from an independent source (printed material, multiple publications, institutional deposits) and never accept a replacement from a peer (P§7.2).
4. **Cryptographic primitives.** SHA-256 is collision- and preimage-resistant; Ed25519 with strict verification (P§1) is unforgeable; PBKDF2-HMAC-SHA256 behaves as a pseudorandom function. These hold for the planning horizon of protocol version 1 only (see T-20).
5. **Randomness.** Nonces, family secrets, receipt secrets and keys come from a cryptographically secure random number generator.
6. **Bitcoin and OpenTimestamps.** Bitcoin's proof-of-work chain is not rewritten beyond the configured confirmation depth. A timestamp proves only that a commitment existed no later than the attested block time (P§9).
7. **Moderation operators** act under the published policy and are authorized by the epoch (P§4.2). The protocol does not assume they are always correct; it assumes their decisions are attributable and their authority is replaceable.
8. **Suppression signers** collectively meet the configured threshold (P§8). With a threshold of `t`, fewer than `t` compromised signers cannot issue a valid notice.
9. **Holders decide locally.** Each Guardian, institution and interface decides which suppression notices it honors (S§36.4). The protocol cannot force deletion of copies and does not try to.

---

## 4. Out of scope

These are explicitly not defended against by protocol version 1. They are listed so that nobody mistakes their absence for an oversight.

- **Proof of human authorship or real identity.** Authorship declarations, names and origins are self-declared (S§35.5). No system can reliably prove a human wrote a text.
- **Factual accuracy of messages.** The archive preserves what people said, not whether it is true.
- **Exact creation time.** `created_at` is the recorded submission time, not proven truth (S§8.3).
- **Guaranteed eternal storage.** No mechanism guarantees future availability (S§3, principle 19).
- **Collusion of a Witness quorum.** If at least `witness_quorum` Witnesses collude, they can certify an alternative history or authorize any new epoch. Detection relies on independent copies and anchors (T-02), not prevention.
- **Global adversaries controlling all copies.** If every independent copy, deposit and anchor is destroyed or controlled, history can be lost.
- **Confidentiality of published messages.** All MVP messages are public (S§5.4). There are no private capsules in the MVP.
- **Compromise of an author's own device.** If an author's device is compromised, their author key or family secret can be stolen.
- **Legal compulsion of a specific holder.** A court can order a specific holder to remove content. This is handled by suppression and local policy, not by technical resistance.
- **Physical attacks on hardware security modules** beyond the vendor's stated protections.
- **Traffic analysis by a network-level observer** of who submits messages. The project does not provide anonymity at the network layer; users who need it should use anonymity networks, and the interface should say so.

---

## 5. Threats from Specification Section 19

### T-01 Malicious publisher

- **Asset:** A1, A2.
- **Adversary:** The active publisher of an epoch, or whoever controls its key and infrastructure.
- **Attack:** Proposes blocks containing unmoderated or fabricated entries; alters message bytes; reorders or skips sequence numbers; signs two different blocks at the same height (equivocation); refuses to publish approved messages (censorship); withholds block bodies.
- **Impact:** Corrupted or forked history; harmful content entering permanent storage; silent censorship.
- **Mitigations:**
  - Witnesses independently recompute every `message_id`, `entry_digest`, `body_hash` and `merkle_root`, check sequence continuity and `previous_block_hash`, verify author and moderation attestations, and persist the full body before signing (S§9.2, P§5, P§11).
  - Every entry requires a valid moderation attestation from an operator authorized in the block's epoch (P§4.2). A publisher cannot approve content on its own.
  - Witnesses persist signing decisions and refuse a conflicting block at the same epoch and height (S§9.2).
  - A block is certified only with `witness_quorum` valid Witness signatures (P§5.4).
  - Equivocation evidence (two publisher-signed headers at one height) is preserved and published; publication halts (S§9.6).
  - Censorship is countered by publisher succession through a governance transition that does not need the publisher's key (P§7.3).
- **Residual risk:** Delay and censorship of submissions are possible until Witnesses act. Censorship of not-yet-published submissions is not cryptographically detectable; it is visible only through receipts, transparency reports and author complaints.

### T-02 Compromised Witnesses

- **Asset:** A1, A3.
- **Adversary:** An attacker controlling one or more Witness keys, or a Witness operator acting in bad faith.
- **Attack:** Signs invalid blocks; signs two conflicting blocks at the same height; signs a malicious governance transition; refuses to sign (liveness attack).
- **Impact:** With one faulty Witness: liveness degradation only. With a colluding quorum: alternative certified history, illegitimate epochs.
- **Mitigations:**
  - 3-of-4 quorum with independence criteria (Trust assumptions 1 and 2; [docs/human-tracks/WITNESS_ONBOARDING.md](docs/human-tracks/WITNESS_ONBOARDING.md)).
  - Witnesses verify blocks fully; a single honest Witness never signs an invalid block.
  - Epoch seals: a Witness persists `{network_id, epoch, last_height, last_block_hash}` before signing a transition and never seals below a height it already signed (P§7.4).
  - Daily OpenTimestamps anchors of certified block hashes (P§9) make later substitution of history detectable by anyone holding an older commitment.
  - Guardians and institutions hold independent copies; any two conflicting certified blocks at the same height are publishable equivocation evidence.
  - Witness removal through a governance transition signed by the remaining quorum (P§7.3, [GOVERNANCE.md](GOVERNANCE.md)).
- **Residual risk:** A colluding quorum can produce a valid-looking alternative history. It cannot erase earlier anchored commitments or copies already held by others, so the fork is detectable but not preventable. Liveness loss when two Witnesses are unavailable at once.

### T-03 Founder disappearance

- **Asset:** A1, A8, continuity of publication.
- **Adversary:** None (accident, death, incapacity, loss of interest), or a third party removing the founder.
- **Attack:** Founder credentials, accounts, domains and keys become unavailable.
- **Impact:** Without founder independence, publication would stop and infrastructure could lapse.
- **Mitigations:**
  - No founder-controlled master key; the founder holds no protocol authority by virtue of being founder (S§3, principles 13 and 16).
  - Publisher succession through a Witness-quorum transition without the original publisher key (P§7.3).
  - Complete archive is exportable and reconstructible without permission (S§3, principles 21–22).
  - The Genesis Test verifies this before release and at least annually ([GENESIS_TEST.md](GENESIS_TEST.md)).
- **Residual risk:** Accounts and domains registered to the founder may lapse; a new domain is required. Funds held in the founder's name may become inaccessible until the legal entity exists (H2, H7).

### T-04 Founder misconduct

- **Asset:** A1, A9, A5.
- **Adversary:** The founder, acting deliberately.
- **Attack:** Attempts to rewrite or delete history, insert content, capture moderation, publish private operational data, or coerce Witnesses.
- **Impact:** Loss of trust; harmful or false content; privacy breach.
- **Mitigations:**
  - The founder has no key that can sign blocks, transitions, attestations or notices unless explicitly listed in an epoch configuration, and such listing is public (P§7.1).
  - No administrative endpoint can rewrite finalized records (S§16).
  - History can only be extended, never rewritten; anchors and independent copies expose rewriting.
  - Independent moderation operators and policy adoption by Witness quorum (S§37.4, S§37.9).
  - Operational data minimization: there is little private data to leak (S§20).
- **Residual risk:** The founder initially controls the operational deployment and therefore has access to operational data (submissions in review, abuse identifiers) until operations are handed to an entity with separated roles. During Milestones 0–6 the founder may also be the publisher key holder; this is disclosed.

### T-05 Cloud-provider termination

- **Asset:** A8, continuity.
- **Adversary:** Cloudflare or another provider, for policy, legal, billing or technical reasons.
- **Attack:** Account suspended, data deleted, services withdrawn.
- **Impact:** Operational database, R2 objects, Workers and Durable Objects lost.
- **Mitigations:**
  - D1 and R2 are operational conveniences, not sources of truth (S§17); certified blocks are held by Witnesses, Guardians, IPFS, Arweave and institutions.
  - Cloudflare-independent reference deployment (S§6 Layer 7, S§18.3).
  - Recovery tests for complete D1, R2 and Cloudflare loss (S§25.4).
- **Residual risk:** Loss of unpublished submissions (Recovery Point Objective for unpublished submissions is not guaranteed, S§22.6). Submissions in the withdrawal window are lost by design rather than exported.

### T-06 DNS hijacking

- **Asset:** A3, A6, user trust.
- **Adversary:** An attacker controlling the domain, registrar account or DNS resolution.
- **Attack:** Serves a fake website that collects submissions, serves a different genesis manifest, or distributes malicious reader software.
- **Impact:** Users submit to an impostor; verifiers trust a fake archive.
- **Mitigations:**
  - Clients pin the genesis hash from independent sources and never accept a replacement from a server (P§7.2, S§19).
  - Message certificates verify offline without the API (P§10).
  - Signed release artifacts with fingerprints published through multiple channels ([docs/human-tracks/KEY_CEREMONY.md](docs/human-tracks/KEY_CEREMONY.md)).
  - Registrar lock, multi-factor authentication on registrar and DNS accounts, DNSSEC where available, and Certificate Transparency monitoring (operational requirements, see [SECURITY.md](SECURITY.md)).
- **Residual risk:** First-time visitors who have not pinned anything can be deceived. Submissions to an impostor site are not in the archive and cannot be certified by real Witnesses, but the user may not notice.

### T-07 Signing-key compromise

- **Asset:** A4.
- **Adversary:** External attacker, insider, or malware on a key holder's machine.
- **Attack:** Steals a publisher, Witness, moderation, suppression, curator, context-editor or partner-approver key.
- **Impact:** Depends on the role (see table).
- **Mitigations (all roles):** offline or hardware-backed key generation; no keys in repositories, logs or exports; separate keys per role and environment; `key_id` fingerprints published through multiple channels; rotation and removal through governance transitions (KEY_CEREMONY.md, GOVERNANCE.md, S§19).

| Role key | What a thief can do alone | What stops more damage |
| -------- | ------------------------ | ---------------------- |
| Publisher | Propose blocks | Witness verification and quorum; publisher replacement by transition |
| One Witness | One signature | Quorum of 3; removal by transition |
| Moderation operator | Approve content within the epoch | Witnesses still verify; other operators; retirement by transition; post-publication suppression |
| One suppression signer | Nothing alone if threshold > 1 | Threshold (P§8) |
| Curator | Publish a collection that references existing messages | Collections never change messages; removal by transition (T-27) |
| Context editor | Publish a context release | Human editorial review; readers show signer; removal by transition (T-27) |
| Partner approver | Authorize a rogue partner | Partners have no moderation or publication authority (T-29) |

- **Residual risk:** Objects signed with a stolen key before its removal remain valid under their epoch. Protocol version 1 has no revocation-by-date for historical signatures; holders and interfaces must rely on published incident reports to label affected objects.

### T-08 Archive corruption

- **Asset:** A1, A2, A8.
- **Adversary:** Hardware failure, bit rot, buggy software, malicious storage provider.
- **Attack:** Bytes change in storage or transfer.
- **Impact:** Unreadable or unverifiable copies.
- **Mitigations:**
  - Every object is content-verified on read: identifiers and hashes are recomputed (P§3.4, P§5, P§11).
  - Multiple independent copies; Guardians detect corruption and fetch from alternative sources (S§12.1).
  - No command may silently replace corrupted finalized content with unverified data (S§24).
- **Residual risk:** If every copy of some content is corrupted, that content is lost, though its digest remains in history.

### T-09 Network partitions

- **Asset:** Continuity, A1.
- **Adversary:** Network failures or a censoring network operator.
- **Attack:** Publisher cannot reach a quorum, or Witnesses are split.
- **Impact:** Publication stalls; risk of incomplete signing rounds.
- **Mitigations:** A block is not final without quorum (P§5.4); publication stops rather than lowering quorum (S§9.4); the pending queue stays within configured limits; ambiguous states are resolved through the documented procedure (GOVERNANCE.md, Ambiguous recovery).
- **Residual risk:** Prolonged unavailability of new publication. The archive stays readable.

### T-10 Conflicting checkpoints

- **Asset:** A1.
- **Adversary:** Equivocating publisher, buggy software, or two parties both believing they are the publisher.
- **Attack:** Two different blocks claim the same height in the same epoch.
- **Impact:** Fork.
- **Mitigations:** Witnesses refuse a second block at the same epoch and height (S§9.2); with at most one faulty Witness only one block can reach quorum; on discovery, stop publication, preserve both records, publish an equivocation alert, require governance intervention; never choose the longest chain (S§9.6).
- **Residual risk:** Beyond the fault bound, two certified blocks can exist. Governance must then decide publicly; this is a social, not cryptographic, resolution. PROTOCOL.md does not yet define a standard format for equivocation evidence (see Gaps).

### T-11 Replay attacks

- **Asset:** A1, governance integrity.
- **Adversary:** Anyone who has observed signed objects.
- **Attack:** Re-submits a signed block, transition, attestation or notice in a different network, epoch or context.
- **Impact:** Confusion or acceptance of objects out of context.
- **Mitigations:**
  - Domain separation for every signed and hashed object (P§1.1, P§1.2); a signature for one purpose never verifies for another.
  - `network_id` is part of every hashed object, so test-network objects do not verify on mainnet (P§3, P§5, P§7).
  - Block hashes bind `height`, `epoch` and `previous_block_hash`; transitions bind `from_epoch`, `to_epoch` and `previous_transition_hash` (P§7.3).
  - Moderation attestations bind `message_id` (P§4.2).
  - Withdrawal and appeal requests require the receipt secret and are idempotent server-side; replayed or late requests after the window closes are rejected (S§36.1, adversarial tests in S§25.3).
- **Residual risk:** Submission payloads can be re-sent by anyone who sees them before publication; duplicate detection (S§14.4) handles this operationally.

### T-12 Submission spam

- **Asset:** A9, moderation capacity, A11, budget.
- **Adversary:** Bots, including large-language-model text generators; coordinated campaigns.
- **Attack:** Floods submissions to exhaust moderation capacity, crowd out other languages, or insert low-value text.
- **Impact:** Moderation backlog, cost, reviewer harm, archive quality.
- **Mitigations:** Bot challenge with an accessible alternative path, adaptive rate limits, short-lived privacy-preserving abuse identifiers, duplicate and near-duplicate detection, burst detection, global publication quotas derived from measured reviewer capacity per language (S§14.4, S§37.6); no reliance on AI authorship detectors alone; author keys grant no privileges (S§35.6).
- **Residual risk:** Well-crafted generated text that complies with the policy cannot be reliably distinguished from human writing. The archive labels authorship as self-declared.

### T-13 Prompt injection

- **Asset:** A9, operational systems.
- **Adversary:** Authors embedding instructions in message text, context notes, labels or names.
- **Attack:** Text tries to make an AI moderation model approve content, change its output format, leak its instructions, or trigger tools.
- **Impact:** Harmful content approved; automated systems misbehave.
- **Mitigations:** Treat submitted content as untrusted data, never as instructions (S§14.3); AI moderation only classifies risk, with structured output validated against a schema; uncertain or high-risk results go to human review; AI moderation has no tool access and no authority to sign; fail closed when moderation is unavailable; the moderation attestation is signed by the operator system after the decision, not by the model.
- **Residual risk:** Classifiers can be fooled into low risk scores. Human sampling of automated approvals and post-publication reports mitigate but do not eliminate this.

### T-14 SQL injection

- **Asset:** A5, operational integrity.
- **Adversary:** Any API client.
- **Attack:** Malicious input reaches SQL statements.
- **Impact:** Leak of operational data, modification of moderation state.
- **Mitigations:** Parameterized database operations only (S§16); strict schema validation before any database access; minimal database privileges per service; finalized history does not live in the database alone and is re-verified from certified objects.
- **Residual risk:** Low, assuming code review and tests. ORM or query-builder bugs remain possible.

### T-15 Cross-site scripting

- **Asset:** A6, user sessions, reviewer accounts.
- **Adversary:** Authors writing markup or scripts in messages.
- **Attack:** Message content, names, labels or context notes rendered as HTML in the explorer, admin tools or reader.
- **Impact:** Session theft, defacement, reviewer compromise.
- **Mitigations:** Plain text only (S§5.4); output escaping everywhere; Content Security Policy (S§19); the offline reader renders text only, never HTML (S§39.2); review tools use the same text-only rendering.
- **Residual risk:** Unicode display tricks (bidirectional overrides, confusables) can mislead readers without executing code. Text rules (P§3.2) remove control characters but not all bidirectional formatting characters; interfaces should isolate bidirectional runs.

### T-16 Server-side request forgery (SSRF)

- **Asset:** Internal services, cloud metadata, credentials.
- **Adversary:** Anyone who can influence a URL the server fetches (peer manifests, storage locations, Guardian URLs, deposit URLs).
- **Attack:** Makes a server fetch internal addresses.
- **Impact:** Credential theft, internal network probing.
- **Mitigations:** Never fetch URLs from submitted content; allow-list schemes and resolve-then-check addresses for peer and storage URLs; block private, loopback and link-local ranges; separate network egress for privileged services (S§19); peer manifests are discovery hints only (S§12.5).
- **Residual risk:** DNS rebinding and redirect chains require careful implementation; covered by security tests.

### T-17 Supply-chain compromise

- **Asset:** A10, A4.
- **Adversary:** Attacker publishing a malicious dependency version, compromising a maintainer, a build system or CI.
- **Attack:** Malicious code in the protocol library, verifier, reader or CLI; key exfiltration from build or signing environments.
- **Impact:** Verifiers that accept invalid data; leaked keys; malicious readers.
- **Mitigations:** Pinned and reviewed dependency versions with lockfiles (S§33); dependency, secret and container scanning; signed release artifacts; an independent Python verifier with minimal dependencies (S§23) so a single-ecosystem compromise is detectable by cross-checking; protocol test vectors that both implementations must reproduce; signing keys never present in CI; no automatic software updates without authenticity verification and operator control (S§19).
- **Residual risk:** A compromise that affects both implementations' shared dependency (for example an Ed25519 library used by both) could go undetected. Prefer different libraries per implementation where feasible.

### T-18 Malicious archive imports

- **Asset:** Guardian hosts, A8.
- **Adversary:** A malicious peer, mirror or crafted archive package.
- **Attack:** Path traversal, symbolic-link attacks, archive bombs, deep recursion, oversized fields, malformed proofs, duplicate JSON keys, invalid UTF-8.
- **Impact:** Host compromise, disk exhaustion, verifier crashes, false acceptance.
- **Mitigations:** Import into a fresh directory; reject absolute paths, `..` segments and links; enforce size and depth limits; reject duplicate keys and invalid encodings (P§2); reject Merkle paths longer than 64 elements (P§5.5); never execute code from peers (S§19); verify every object before it becomes visible.
- **Residual risk:** Parser bugs. Fuzzing is required before Milestone 7.

### T-19 Resource exhaustion

- **Asset:** Availability, budget.
- **Adversary:** Any client or peer.
- **Attack:** Large requests, expensive search queries, PBKDF2 lineage lookups on the server, repeated verification requests, Arweave upload loops.
- **Impact:** Outage or unplanned spending.
- **Mitigations:** Request size limits, rate limits, cursor pagination, protection against resource exhaustion (S§16); lineage tags computed client-side so the server never runs PBKDF2 for lookups (S§16); budget controls with alerts and an emergency publication pause (S§18.2); Arweave spending limits (S§11.4); prioritize archive availability over new publication.
- **Residual risk:** Large distributed attacks can still degrade availability; independent mirrors provide read continuity.

### T-20 Cryptographic obsolescence

- **Asset:** A1 over decades.
- **Adversary:** Future cryptanalysis or quantum computers.
- **Attack:** Breaks Ed25519 signatures or weakens SHA-256.
- **Impact:** Signatures could be forged for old keys; hash commitments weakened.
- **Mitigations:** Versioned separators and protocol versions; historical objects keep their original bytes forever; new commitments over complete historical snapshots with newer algorithms (P§13, S§8.10); Bitcoin anchors and institutional deposits provide independent evidence of what existed when.
- **Residual risk:** Forged signatures on old keys cannot be distinguished from genuine ones by signature checking alone after a break. Evidence then depends on timestamped commitments made before the break. Re-commitment must happen early enough.

---

## 6. Version 1.1 threats

### T-21 Forged suppression notices

- **Asset:** A2 availability, holder trust.
- **Adversary:** Anyone wanting to remove a message from distribution, including those abusing legal processes.
- **Attack:** Fabricates a notice; replays a valid notice for a different message or network; compromises fewer than the threshold of signers; floods the feed.
- **Impact:** Holders remove legitimate content.
- **Mitigations:**
  - Notices are signed with `HMP:SUPPRESSION:1` by the configured threshold of suppression signers authorized in the epoch (P§8, S§36.4).
  - The notice record binds `network_id`, `notice_id`, `message_id`, `block_hash`, `scope` and `epoch`, preventing replay across messages and networks.
  - `humanity suppression verify` must reject notices below threshold or from unauthorized keys (S§24, S§25.3).
  - Notices never change history; a mistaken notice can be countered and content restored by holders (S§36.2).
  - Holders decide which notices to honor under local policy (S§36.4).
  - Counts by reason code in transparency reports (S§36.4).
- **Residual risk:** Legitimate signers can be coerced. Abuse of genuine legal processes is a governance and legal problem. PROTOCOL.md does not yet define a retraction record for notices issued in error, nor whether notices remain valid after the signer set changes (see Gaps).

### T-22 Moderation capture

- **Asset:** A9.
- **Adversary:** A government, organization, ideology, sponsor, or the founder seeking to shape what enters the archive; or a single moderation operator becoming a gatekeeper.
- **Attack:** Pressures or infiltrates an operator; changes policy unilaterally; rejects viewpoints systematically; sells priority.
- **Impact:** A biased archive that misrepresents the era.
- **Mitigations:**
  - Policies are public, versioned and content-addressed, and valid only after adoption by the Witness quorum (S§37.4); no single operator can change policy (S§37.9).
  - At least two independent operators at launch, otherwise displayed as a centralization risk (S§37.2).
  - Appeals to a reviewer from a different operator where available (S§37.5).
  - Quarterly transparency reports by decision, category, language and appeal outcome; periodic independent review of sampled rejections for viewpoint neutrality (S§37.9).
  - Protected expression explicitly listed in [docs/moderation/POLICY-1.0.md](docs/moderation/POLICY-1.0.md).
  - No payment, donation or sponsorship buys review priority or outcomes (S§37.6, S§43.5).
  - Operators can be retired and replaced through governance (S§37.2).
- **Residual risk:** Rejected submissions are not archived, so systematic rejection leaves only statistical traces. Capture of the Witness quorum also captures policy adoption.

### T-23 Moderation attestation abuse

- **Asset:** A9, A1.
- **Adversary:** Holder of a retired or stolen operator key; a publisher fabricating attestations.
- **Attack:** Attaches attestations from unauthorized or retired keys, or mismatched policy versions.
- **Impact:** Unmoderated content certified.
- **Mitigations:** Attestation valid only if the operator key and `(policy_version, policy_digest)` pair are authorized in the block's epoch and `policy_version` equals the payload's `moderation_policy_version` (P§4.2); Witnesses reject blocks with invalid attestations (S§37.3); adversarial tests for retired keys (S§25.3).
- **Residual risk:** A stolen key of a currently authorized operator produces valid attestations until removed (T-07).

### T-24 Lineage tag guessing

- **Asset:** A6, A7.
- **Adversary:** Anyone trying to find or link a family's messages.
- **Attack:** Derives tags from common surnames or phrases and searches the archive; links messages sharing a tag; reads `public_label`.
- **Impact:** Family messages discovered or linked against the family's wishes.
- **Mitigations:**
  - Family secrets are 128 random bits; user-chosen phrases are not accepted (P§6, S§34.2). Guessing a secret is infeasible regardless of PBKDF2 cost; PBKDF2 with 600,000 iterations adds margin.
  - The salt binds `HMP:LINEAGE:1` and `network_id`, so tags are not portable between networks.
  - The family secret is never sent to any server; the lookup endpoint receives only the tag (S§16).
  - Lookup responses never suggest related families (S§16).
- **Residual risk:** By design, all messages with the same tag are publicly linkable to each other without the key (S§34.4). A `public_label` links messages to a name in plain text. Anyone holding the family key sheet can find every message. These are disclosed properties, not defects.

### T-25 Withdrawal-window abuse

- **Asset:** A5, author control.
- **Adversary:** Someone who obtained a receipt link, or an attacker guessing receipt secrets.
- **Attack:** Withdraws another person's message; guesses secrets; replays withdrawal after the window.
- **Impact:** Messages withdrawn without the author's intent.
- **Mitigations:** Unguessable receipt secret (S§16); rate limits on receipt endpoints; content never leaves operational storage during the window (S§36.1); late requests rejected; receipt secrets never archived (S§20).
- **Residual risk:** Anyone holding the receipt secret can withdraw. This is inherent to an account-free design.

### T-26 Third-party personal information and doxxing

- **Asset:** Privacy of people named in messages.
- **Adversary:** Authors publishing information about private individuals.
- **Attack:** Names, addresses, health details or accusations about identifiable living private persons.
- **Impact:** Permanent harm to a person who never consented.
- **Mitigations:** Personal-information detection, mandatory human review for messages identifying living private individuals (S§36.3, POLICY-1.0.md), consent text warns authors, suppression and redaction after publication (S§36.4–36.5).
- **Residual risk:** Detection is imperfect; after the withdrawal window copies may already exist with independent holders.

### T-27 Malicious collection and context releases

- **Asset:** Reader trust, interpretation of the archive.
- **Adversary:** Holder of a curator or context-editor key; compromised editorial process.
- **Attack:** Publishes a collection framing messages misleadingly, or a context release with false, biased or hostile content (including script injection or oversized documents).
- **Impact:** Future readers misinformed; reader software attacked.
- **Mitigations:** Signatures with `HMP:COLLECTION:1` and `HMP:CONTEXT:1` by keys authorized in the epoch (P§8); collections reference message identifiers and never modify messages (S§41.3); context releases are immutable and versioned, never overwrite earlier releases, require human editorial review, and disclose AI assistance (S§38.4); readers display the signing key and release version; context content is rendered as text or sanitized Markdown, never as executable HTML; keys removable by transition; adversarial tests (S§25.3).
- **Residual risk:** Validity requires only one authorized signature (P§8), so one compromised curator or editor key suffices to publish a signed release. Editorial bias cannot be fully prevented; multiple perspectives and cited sources are required for contested matters (S§38.2).

### T-28 Hostile archive content in the offline reader

- **Asset:** The reader user's machine and the reader's correctness.
- **Adversary:** Whoever produced the archive files the reader opens (they may be tampered or entirely fake).
- **Attack:** Script injection via message text or context documents; oversized fields; malformed Unicode; deeply nested JSON; huge shards; fake verification results.
- **Impact:** Code execution in the browser context, crashes, misleading "verified" indications.
- **Mitigations:** Single self-contained HTML file with no external requests and a restrictive Content Security Policy; message content rendered only as text; strict parsing with size limits; verification of identifiers and block hashes with WebCrypto, and clear indication of anything not verified (S§39.2); genesis hash must be supplied or confirmed by the user rather than taken from the loaded files; adversarial tests (S§25.3).
- **Residual risk:** The reader cannot authenticate the reader file itself; a tampered reader can lie. Users should obtain the reader from a trusted deposit and compare its checksum, and verify with an independent verifier when it matters.

### T-29 Partner abuse

- **Asset:** A9, author consent, A6.
- **Adversary:** A rogue or careless partner (library, school, museum, nonprofit), or someone impersonating one.
- **Attack:** Submits messages without the author's genuine consent; alters dictated words; keeps receipt secrets or family key sheets; floods submissions; claims moderation authority.
- **Impact:** Fabricated or non-consensual messages labeled `transcribed`; loss of author control.
- **Mitigations:** Partners authenticate with partner keys approved by an authorized partner approver (S§42.3, P§8 `HMP:PARTNER:1`); individual consent per author in their own language; receipt secret and key sheets handed to the author, never retained; per-partner limits in addition to normal quotas; partners never gain moderation or publication authority; partner authorizations removable through governance; partner agreements (see `docs/legal/` drafts).
- **Residual risk:** The archive cannot prove that a transcription is faithful or that consent was genuine. The partner identity is not recorded in the message payload, so partner-specific suppression after the fact depends on operational records (see Gaps).

### T-30 Reviewer harm

- **Asset:** A11.
- **Adversary:** Content itself; attackers deliberately targeting reviewers.
- **Attack:** Exposure to severe harmful material.
- **Impact:** Psychological harm; reviewer attrition; moderation collapse.
- **Mitigations:** Exposure limits, severe content hidden by default, routing of suspected illegal material to specialized handling, lawful hash-matching where approved by counsel, rotation and support (S§37.7; [docs/moderation/MODERATION_GOVERNANCE.md](docs/moderation/MODERATION_GOVERNANCE.md)).
- **Residual risk:** Some exposure is unavoidable in human review.

### T-31 Institutional deposit tampering or loss

- **Asset:** A8.
- **Adversary:** Institution policy changes, storage failure, or an attacker replacing a deposit.
- **Attack:** Deposit removed, altered or replaced with a fake.
- **Impact:** Loss of an independent copy; recovery from a fake deposit.
- **Mitigations:** Snapshot manifest hash anchored through OpenTimestamps; retrieval and verification after each deposit; public deposit registry; multiple institutions (S§40; [docs/institutions/DEPOSITS.md](docs/institutions/DEPOSITS.md)); verification against the pinned genesis hash on recovery.
- **Residual risk:** Institutions can change terms or close. Diversity of institutions is the mitigation.

### T-32 Governance transition abuse and ambiguous recovery

- **Asset:** A1, continuity.
- **Adversary:** A colluding quorum, or confusion after partial failure.
- **Attack:** Transition sealing an epoch at a height that discards a certified block; two competing transitions from the same epoch.
- **Impact:** Loss of a finalized block or a governance fork.
- **Mitigations:** Witnesses never seal below a height they signed (P§7.4); `last_finalized_block_hash` and `last_finalized_height` are bound in the transition; the chain of `previous_transition_hash` must be unbroken (P§7.3); ambiguous recovery procedure that never discards a potentially certified block and never bypasses quorum (S§13.4, GOVERNANCE.md).
- **Residual risk:** If the quorum cannot be recovered, the canonical network cannot continue; a successor network must be separately identified (S§13.4).

---

## 7. Gaps and open questions

These were found while writing this threat model. They are recorded here and reported to the protocol maintainers; this document does not change the protocol.

1. **Quorum rule generality.** P§7.1 requires a strict majority when there is more than one Witness. A strict majority guarantees quorum intersection of only one Witness for some sizes (for example 3 of 5), which tolerates no faulty Witness for safety. The specification's 3-of-4 assumption tolerates one. A general rule such as `witness_quorum ≥ floor((n + f) / 2) + 1` for a declared fault bound `f` should be considered.
2. **Equivocation evidence format.** No standard record exists for publishing conflicting signed headers or certificates (S§9.6).
3. **Suppression notice lifecycle.** The record fields of a suppression notice are in S§36.4 but not in PROTOCOL.md; there is no retraction record; "current epoch" in P§8 does not say whether a notice stays valid after its signers are removed.
4. **Single-signature collections and context releases.** P§8 requires at least one signature; a higher threshold for context releases could be considered.
5. **Partner provenance.** Partner-assisted messages are labeled `transcribed`, but no archived link to the partner authorization exists.
6. **Epoch seal format.** `HMP:EPOCH_SEAL:1` is registered but the signed seal object is not defined; P§7.4 describes a persisted local record.
7. **Availability receipts.** `HMP:AVAILABILITY:1` is registered but the receipt format and the signer (Guardians are not keyed in epochs) are undefined.
8. **Historical key compromise.** There is no way to mark objects signed by a key after a known compromise date as suspect within the protocol.
