# Governance

**Status:** Draft, Milestone 0. Describes the protocol authority model of HMP version 1. The data formats are normative in [PROTOCOL.md](PROTOCOL.md) Section 7; the requirements are in the [specification](docs/specification/SPECIFICATION.md) Sections 9, 13 and 37. Where this document and those disagree, they win.

This document covers **protocol governance**: who may sign what, and how that changes. It does not cover the legal entity, its board, or finances; those are drafted in [docs/legal/LEGAL_FRAMEWORK.md](docs/legal/LEGAL_FRAMEWORK.md) and remain open until a legal entity exists (track H2).

---

## 1. Principles

1. **Authority is a public key in an epoch, never a person or an account.** Nobody, including the founder, has protocol authority unless a key they hold is listed in the current epoch configuration.
2. **Application administration is separate from protocol authority.** Running the website, database or cloud account grants no power over history.
3. **Roles are separated.** Publisher keys, Witness keys, moderation keys, suppression keys, curator, context-editor and partner-approver keys are distinct. Financial credentials never confer archival authority.
4. **No master key.** There is no founder-controlled recovery override and no key that can rewrite history.
5. **Every change is public and verifiable.** Every authority change is a signed governance transition that anyone can verify from the genesis manifest onward.
6. **History is extended, never rewritten.**
7. **Moderation is governed like publication** (specification principle 25).

---

## 2. Roles

| Role | Authorized by | Can | Cannot |
| ---- | ------------- | --- | ------ |
| **Publisher** | `publisher_key` in the epoch (one per epoch) | Propose blocks; sign block hashes (`HMP:PUBLISHER_SIG:1`) | Certify its own blocks; approve content; change governance |
| **Witnesses** | `witness_keys`, with `witness_quorum` | Verify and certify blocks (`HMP:WITNESS_SIG:1`); approve governance transitions (`HMP:GOVERNANCE_SIG:1`); adopt moderation policies by including them in a new epoch; seal epochs | Publish blocks alone; act below quorum |
| **Moderation operators** | `moderation_operator_keys` | Sign moderation attestations (`HMP:MODERATION:1`) under an adopted policy | Change policy alone; publish; override Witnesses |
| **Suppression signers** | `suppression_signer_keys`, with `suppression_threshold` | Jointly issue suppression notices (`HMP:SUPPRESSION:1`) | Alter history; force any holder to delete content |
| **Curators** | `curator_keys` | Sign collection manifests (`HMP:COLLECTION:1`) | Modify messages; rank authors |
| **Context editors** | `context_editor_keys` | Sign Era Context Archive releases (`HMP:CONTEXT:1`) | Overwrite earlier releases |
| **Partner approvers** | `partner_approver_keys` | Sign partner authorizations (`HMP:PARTNER:1`) for assisted submission | Grant partners moderation or publication authority |
| **Guardians** | Nobody; anyone may run one | Replicate, verify, serve and export the archive; decide locally which suppression notices to honor | Gain governance or Witness authority by running a node |
| **Authors** | Nobody | Submit, withdraw during the window, appeal, optionally sign with an author key | Gain privileges from an author key |

Guardians are listed because they are essential to preservation, but they hold no protocol authority. That is deliberate: preservation must not depend on permission.

Reviewer identities are not published. Reviewers act under a moderation operator; the operator's key is what the archive records.

---

## 3. Epochs

An **epoch** is a numbered period during which one epoch configuration (PROTOCOL.md Section 7.1) is in force. Epoch 1 is defined in the genesis manifest (`initial_epoch`). Each later epoch is created by a governance transition.

An epoch configuration lists every authorized key and threshold for all roles in Section 2. A block, attestation or signed record is valid only relative to the epoch that authorized its signer:

- A block belongs to the epoch named in its header and must be signed by that epoch's publisher and certified by that epoch's Witness quorum.
- A moderation attestation is valid only if the operator key and the `(policy_version, policy_digest)` pair are authorized in the epoch of the block that contains it. A message approved under an operator that is retired before the message is included in a block must be re-attested by an operator authorized in the new epoch.
- Epoch `e` covers heights from its start height up to the `last_finalized_height` recorded in the transition to `e + 1`. Epoch `e + 1` starts at `last_finalized_height + 1`.

The current epoch, its full configuration and its transition certificate are public at `/governance/transitions.json` in every archive export and through `GET /v1/governance/epochs`.

---

## 4. Governance transitions

A transition moves the network from epoch `e` to `e + 1`. Its exact format is in PROTOCOL.md Section 7.3. In plain terms, a valid transition certificate:

1. Names consecutive epochs and links to the previous transition (or the genesis hash for the first transition).
2. Binds the last finalized block of epoch `e` by hash and height.
3. Contains the complete new epoch configuration.
4. States a non-empty reason.
5. Is approved by at least the quorum of epoch `e`'s Witnesses.
6. Is accepted by every newly added Witness key and by the new publisher key if the publisher changed.

The original publisher key is never required.

### 4.1 Procedure

1. **Proposal.** Anyone may draft a proposal, but only the current Witnesses can make it valid. The draft is created with `humanity governance propose-transition` and published for review together with a plain-language explanation.
2. **Review period.** Except in emergencies (Section 8), the proposal is public for at least 14 days before Witnesses sign. This period is a governance rule of this document, not a protocol rule.
3. **Epoch seal.** Each Witness that intends to approve first persists an epoch seal `{network_id, epoch, last_height, last_block_hash}` and from then on refuses further block proposals for epoch `e` (PROTOCOL.md Section 7.4). A Witness never seals below a height it has already signed.
4. **Agreement on the last finalized block.** The proposal's `last_finalized_block_hash` and `last_finalized_height` must equal what every approving Witness sealed. If Witnesses disagree, the ambiguous recovery procedure applies (Section 7).
5. **Signatures.** Witnesses sign with `humanity governance sign-transition`. New Witnesses and a new publisher sign acceptance.
6. **Verification.** Anyone verifies with `humanity governance verify-transition`. The certificate is valid only when all rules in PROTOCOL.md Section 7.3 pass.
7. **Publication.** The certificate is published in the archive (`/governance/transitions.json`), replicated to Guardians and institutions, and its hash is included in the next anchor commitment. An announcement is published through every channel the project uses.
8. **Activation.** The first block of epoch `e + 1` references `last_finalized_block_hash` as its `previous_block_hash`.

### 4.2 What a transition can change

Any field of the epoch configuration: publisher, Witness set and quorum, moderation operators, adopted moderation policies, suppression signers and threshold, curators, context editors and partner approvers.

A transition cannot change the genesis manifest, historical blocks, historical signatures or the protocol version. Protocol changes follow Section 10.

---

## 5. Publisher succession without the founder

Publisher succession is a transition whose `new_config` contains a different `publisher_key`. It needs:

- The current Witness quorum.
- The new publisher's acceptance signature.
- Nothing from the old publisher, the founder, the original cloud account, the original domain, the original repository host or the original database.

Succession is triggered when:

- The publisher asks to step down.
- The publisher is unreachable for more than 14 days while approved messages are waiting (governance rule of this document).
- The publisher key is suspected compromised (Section 8).
- The publisher equivocates or repeatedly proposes invalid blocks.
- The Witnesses decide, by quorum, that a change is needed for continuity.

The incoming publisher must be able to operate the Cloudflare-independent reference deployment, must have completed the key ceremony ([docs/human-tracks/KEY_CEREMONY.md](docs/human-tracks/KEY_CEREMONY.md)), and must not be the operator of any Witness in the new epoch.

The Genesis Test ([GENESIS_TEST.md](GENESIS_TEST.md)) exercises this procedure end to end before every major release.

---

## 6. Witness onboarding and removal

Selection and independence criteria, responsibilities and infrastructure requirements are in [docs/human-tracks/WITNESS_ONBOARDING.md](docs/human-tracks/WITNESS_ONBOARDING.md). The draft agreement is [docs/legal/WITNESS_AGREEMENT.md](docs/legal/WITNESS_AGREEMENT.md).

### 6.1 Adding a Witness

Candidates apply with a self-signed candidacy (`humanity join witness`, Specification Section 49). The step-by-step procedure for the current Witnesses, including `humanity governance plan-witnesses`, is in [docs/participants/ADMISSION.md](docs/participants/ADMISSION.md).

1. The candidate meets the independence criteria and signs the Witness agreement (once it has been reviewed by counsel).
2. The candidate generates a key in a key ceremony and publishes its `key_id` through at least two channels independent of the project.
3. The candidate runs a Witness node on the test network for at least 30 days, verifying blocks without signing production blocks.
4. A transition adds the key. The new Witness signs acceptance. The quorum is adjusted if needed so that the fault assumption still holds (Section 6.3).

### 6.2 Removing a Witness

A Witness is removed through a transition signed by the quorum of the current epoch. The removed Witness's signature is not needed. Reasons include voluntary exit, unavailability for more than 30 days, key compromise, equivocation, loss of independence (for example acquisition by another Witness operator) and breach of the agreement. The reason is stated publicly in the transition, without personal data.

### 6.3 Quorum and size rules

- Production target: 4 independent Witnesses, quorum 3 (specification Section 9.1).
- The quorum is never lowered automatically. Lowering it requires a transition with a stated reason.
- With `n` Witnesses and at most `f` faulty, any two quorums must share at least `f + 1` Witnesses; equivalently `witness_quorum ≥ floor((n + f) / 2) + 1`. For `n = 4`, `f = 1` this gives 3. PROTOCOL.md currently requires only a strict majority; this document's rule is stricter and applies to production epochs.
- If the number of available Witnesses falls so far that quorum is at risk, the priority is to add Witnesses before more are lost.

---

## 7. Ambiguous recovery

This implements specification Section 13.4. It applies when incomplete signing rounds, crashes or conflicting proposals make it unclear which block is the last safely finalized one.

1. **Halt.** The publisher stops proposing. Witnesses stop signing new blocks for the affected epoch. The network status is set to "publication paused — ambiguous state". The archive remains readable.
2. **Collect evidence.** Every Witness exports its persisted signing decisions for the affected heights (`GET /v1/witness/decisions/{epoch}/{height}`), its epoch seal if any, and the block bodies it stored. The publisher and Guardians export what they hold. Evidence is published.
3. **Find every potentially certified block.** A block is potentially certified if any party can show `witness_quorum` valid Witness signatures for it, or if the signatures known to exist plus the signatures of Witnesses whose decisions are unknown could reach quorum.
4. **Never discard a potentially certified block.** If exactly one candidate exists at the highest ambiguous height, it is treated as finalized and the transition seals the epoch at or above it.
5. **Conflicting certified blocks** at the same height indicate more faulty Witnesses than the trust assumption allows. Both are preserved as evidence, an equivocation alert is published, and the faulty Witnesses are identified from their signatures. Resolution requires a transition approved by a quorum that excludes no honest Witness; the transition reason must document the conflict, which block is continued, and why. The other block remains published as evidence.
6. **Do not bypass the quorum.** No single party, including the founder or the publisher, can settle the ambiguity alone.
7. **If quorum cannot be recovered**, the canonical network enters Read-only Preservation Mode: the archive remains readable and independently verifiable, but no new block can be certified under its rules. A successor network may be created with a new genesis manifest that references the old archive's last known state, but it must use a different `network_id` and must not claim uninterrupted canonical authority. This limitation is permanent and intentional.

---

## 8. Emergencies

- **Key compromise.** The affected role's key is removed by a transition as quickly as a quorum can sign. The 14-day review period (Section 4.1) may be shortened to the time needed to collect signatures. The transition reason says "key compromise" and links to an incident report published under [SECURITY.md](SECURITY.md).
- **Emergency publication pause.** Any Witness may refuse to sign, and the publisher may pause publication, at any time, without a transition. Pausing never deletes or changes history.
- **Moderation unavailable.** If no authorized moderation operator is available, publication pauses and submissions queue within configured limits (specification Section 37.10).

---

## 9. Founder limitations

During the bootstrap period the founder may operate the initial deployment and may hold one role key in early epochs. The following limits apply at all times:

1. The founder holds no key that is not listed publicly in an epoch configuration.
2. In production epochs, the founder or any organization the founder controls may hold **at most one** of: the publisher key, or one Witness key. The founder never controls a Witness quorum.
3. The founder's signature is never required for any transition.
4. The founder cannot veto a transition, a policy adoption or a publisher succession.
5. The founder does not take part in the recovery team of any Genesis Test (specification Section 22.3).
6. Any role the founder holds is disclosed on the network health dashboard.
7. Founder accounts on infrastructure providers, domains and repository hosts are application administration, not protocol authority, and are to be transferred to the legal entity when it exists (track H2).

---

## 10. Moderation policy adoption

1. A new policy version is published as a text document (see [docs/moderation/POLICY-1.0.md](docs/moderation/POLICY-1.0.md)) with its SHA-256 digest.
2. Public comment for at least 30 days.
3. Adoption: a transition adds `{version, digest}` to `moderation_policies` in the new epoch. Policies can only become valid through Witness-quorum adoption. No single moderation operator can adopt or change a policy.
4. Retiring an old policy version removes it from `moderation_policies`; messages already published under it remain valid, because attestations are checked against the epoch of their block.

Details: [docs/moderation/MODERATION_GOVERNANCE.md](docs/moderation/MODERATION_GOVERNANCE.md).

---

## 11. Protocol changes

Changes to HMP are not governance transitions. They follow the specification change process ([CONTRIBUTING.md](CONTRIBUTING.md)): a reviewed change to `docs/specification/SPECIFICATION.md` and `PROTOCOL.md`, an entry in `docs/specification/CHANGELOG.md`, new test vectors passing in both reference implementations, and, after the production genesis manifest is published, a new protocol version with new domain separators. Historical objects keep their original bytes forever.

---

## 12. Changing this document

1. Changes are proposed as a pull request (or equivalent patch on any successor repository host) with a rationale.
2. Changes that weaken a protection (for example shorter review periods, fewer independence criteria, or more founder authority) require explicit approval recorded from the project operator and, once production Witnesses exist, a public statement of support from a Witness quorum.
3. A change to this document never changes protocol rules. If a governance rule here must become a protocol rule, it goes through Section 11.
4. Every change is recorded in the document's history and summarized in the next transparency report.

---

## 13. Open questions

- Formal decision rights of the future legal entity relative to the Witness quorum (track H2).
- Whether a minimum number of independent moderation operators should be a protocol rule rather than a governance rule.
- How to select the recovery team for the Genesis Test so that it is credibly independent (track H6).
- Whether Guardians should eventually have a voice in governance, and how, without making preservation conditional on permission.
