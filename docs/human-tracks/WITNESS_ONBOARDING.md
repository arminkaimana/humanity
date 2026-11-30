# Witness Onboarding

**Status:** Draft, Milestone 0. Track H1. Related: [GOVERNANCE.md](../../GOVERNANCE.md) Section 6, [KEY_CEREMONY.md](KEY_CEREMONY.md), [../legal/WITNESS_AGREEMENT.md](../legal/WITNESS_AGREEMENT.md) (draft, not reviewed by counsel).

This guide is for organizations or individuals considering becoming a Witness of the Humanity Network, and for the people who evaluate candidates. No candidate has been contacted.

## 1. What a Witness does

A Witness is an independent checkpoint authority. For every block the publisher proposes, the Witness:

1. Validates the genesis trust root and the current governance epoch.
2. Verifies the publisher signature and the previous finalized block.
3. Recalculates every message identifier, entry digest, body hash and Merkle root.
4. Verifies author and moderation attestations.
5. Checks ordering and sequence continuity.
6. Stores the complete block body.
7. Persists its signing decision.
8. Only then returns its signature.
9. Refuses any conflicting block at the same height and epoch.

Witnesses also approve governance transitions, including publisher succession and changes to the moderation operator set, and seal epochs before doing so.

The production configuration is 4 Witnesses with a quorum of 3. The security of this configuration assumes **at most one** faulty Witness. That is why independence matters more than anything else.

## 2. Selection criteria

### 2.1 Independence (mandatory)

A candidate must be independent of:

- The publisher of any epoch in which it would serve.
- Every other Witness.
- Every moderation operator.
- The founder and any organization the founder controls.

Independence means no common control, ownership, management, employment, funding dependency or close family relationship that could make two roles act as one. Four servers run by one operator are one Witness.

### 2.2 Diversity (target for the founding set)

- At least **3 jurisdictions** across the 4 Witnesses.
- At least **3 infrastructure providers** (cloud, hosting or on-premises).
- Different organizational types where possible (for example a university, a library or archive, a nonprofit, an independent technical organization).

### 2.3 Capability

- Ability to operate a Linux server or container host reliably, with monitoring and backups.
- Ability to perform a key ceremony and keep a key offline or in hardware.
- A named primary and secondary contact able to act within the agreed response time.
- Willingness to take part in the Genesis Test and in ambiguous recovery when needed.

### 2.4 Integrity

- Commitment to decide independently and to refuse pressure from any party, including the founder.
- Public declaration of conflicts of interest.
- Acceptance of the Witness agreement (after counsel review).

## 3. Responsibilities

- Keep the Witness node running and up to date with authentic, signature-verified releases.
- Respond to block proposals within the agreed time.
- Never sign two blocks at the same epoch and height.
- Persist epoch seals before signing transitions; never seal below a signed height.
- Keep signing decisions and block bodies; make them available for recovery.
- Report suspected key compromise immediately.
- Give notice before leaving when possible (proposed: 60 days).
- Publish the Witness's `key_id` through at least two channels it controls (Section 6).

## 4. Hardware and infrastructure requirements

Targets to validate by benchmark before Milestone 3:

| Item | Minimum (initial) | Notes |
| ---- | ----------------- | ----- |
| CPU | 1–2 cores | Verification is hashing and signature checks |
| Memory | 1–2 GiB | |
| Storage | 10 GiB initially, growing with the archive | Durable, backed up; full block bodies are stored |
| Network | Stable HTTPS endpoint; outbound access to the publisher and peers | |
| Operating system | Maintained Linux distribution with security updates | Docker supported |
| Time | Clock synchronized (NTP) | |
| Key storage | Hardware security key, HSM, or an offline signing host | See [KEY_CEREMONY.md](KEY_CEREMONY.md) |
| Backups | Encrypted backups of signing decisions and stored bodies in a second location | Never back up the secret key with the data |
| Monitoring | Alerts for downtime, disk usage and failed verifications | |
| Access | Separate administrative credentials, phishing-resistant multi-factor authentication | Not shared with any other role holder |

The Witness must not run in the same cloud account as the publisher or any other Witness.

## 5. Onboarding steps

The tooling for every step exists: [../participants/WITNESS_GUIDE.md](../participants/WITNESS_GUIDE.md) (candidate side) and [../participants/ADMISSION.md](../participants/ADMISSION.md) (review and transition). Candidacies are self-signed records (PROTOCOL.md Section 8.1) published at `/v1/enrollment/witness-candidacies`.

1. **Candidate review** against Section 2, recorded publicly in summary (organization type, jurisdiction, infrastructure provider, declared conflicts), without personal data unless the candidate agrees.
2. **Agreement** signed (only after counsel review of the draft).
3. **Key ceremony** following [KEY_CEREMONY.md](KEY_CEREMONY.md). Test-network and production keys are separate.
4. **Fingerprint publication** of the `key_id` through at least two independent channels.
5. **Test network operation** for at least 30 days, verifying and signing test-network blocks only.
6. **Governance transition** adding the production key; the new Witness signs acceptance.
7. **Announcement** on the network health dashboard with the agreed public description.

## 6. Fingerprint publication channels

Examples (the Witness chooses at least two that the project does not control): the Witness organization's own website, a signed statement in a public repository owned by the Witness, a printed publication, an institutional deposit, a public mailing list post. The project publishes the same `key_id` in the epoch configuration. Discrepancies stop onboarding.

## 7. Leaving

The Witness announces its intention, continues signing until a transition removes its key, hands over or retains records as agreed, and destroys its key after the removal transition is certified (keeping a record of destruction).
