# Roadmap

**Status:** The project is at Milestone 0. Nothing below is a promise of dates. Milestones are sequential gates: a milestone is complete only when its deliverables exist and are tested, not when they are described. Source: specification Sections 29, 31, 44.

Human-dependent tracks (H1–H8) run in parallel with every milestone and are tracked in [docs/human-tracks/STATUS.md](docs/human-tracks/STATUS.md).

---

## MVP milestones

### Milestone 0 — Project foundation

- Repository scaffold.
- AGENTS.md.
- Architecture documentation.
- Threat model ([THREAT_MODEL.md](THREAT_MODEL.md)).
- Protocol specification draft ([PROTOCOL.md](PROTOCOL.md)).
- Dependency inventory.
- Implementation task board.
- **v1.1:** domain separator registry; legal framework drafts ([docs/legal/](docs/legal/LEGAL_FRAMEWORK.md)); moderation governance draft ([docs/moderation/MODERATION_GOVERNANCE.md](docs/moderation/MODERATION_GOVERNANCE.md)); human-track board.

### Milestone 1 — Verifiable protocol

- Genesis manifest.
- Canonical message schemas.
- Hashing.
- Merkle trees.
- Signature implementation.
- Block validation.
- Independent test vectors.
- **v1.1:** entry digests; redaction-compatible body hash; lineage tag derivation; author and moderation attestations; Python reference verifier passing the same test vectors.

Do not proceed until deterministic protocol tests pass.

### Milestone 2 — Application platform

- Public frontend.
- Submission API.
- Temporary storage.
- Moderation pipeline.
- Administrative review.
- Public search interface.
- **v1.1:** withdrawal window; lineage capsule and author key flows in the browser; keepsake certificate; low-bandwidth mode; moderation operator tooling with attestations.

### Milestone 3 — Publication engine

- Durable coordinator.
- Block generation.
- Publisher signing.
- Witness certification.
- Crash-safe state machine.
- Public certificates.
- **v1.1:** block entries with attestations; suppression notice handling.

### Milestone 4 — Preservation network

- Guardian Node.
- IPFS integration.
- Arweave adapter.
- OpenTimestamps integration.
- Archive exports.
- Network health monitoring.
- **v1.1:** offline Humanity Reader; Era Context Archive release pipeline; institutional deposit tooling with at least one completed deposit.

### Milestone 5 — Independent governance

- Governance certificates.
- Witness membership rules.
- Publisher succession.
- Portable deployment.
- Independent archive reconstruction.
- **v1.1:** moderation operator succession; collection curator governance.

### Milestone 6 — Genesis Test

- Infrastructure disappearance simulation.
- Complete archive reconstruction.
- Cryptographic integrity verification.
- Publisher succession.
- Continued publication.
- Documented actual results ([GENESIS_TEST.md](GENESIS_TEST.md)).
- **v1.1:** moderation succession; recovery from an institutional deposit.

### Milestone 7 — Release readiness

- Security review findings.
- Privacy and moderation documentation.
- Deployment guide.
- Operational runbooks.
- Budget configuration.
- Release artifacts.
- Public documentation.
- Known limitations.
- **v1.1:** counsel-reviewed legal documents; Founding Collection ready for launch; partner-assisted submission with at least one partner.

External dependencies, independent operators, legal review and production credentials require human participation. Each milestone report lists these blockers explicitly.

---

## After MVP validation

These phases are directions to investigate, not commitments.

### Phase 2 — Community expansion

- Additional languages.
- Independent regional mirrors.
- Guardian desktop application.
- Improved peer discovery.
- More independent publishers under a reviewed coordination model.
- Historical collections.

### Phase 3 — Intergenerational communication

New archival messages may reference historical message identifiers, so that a person in a later century can respond to a message from this one. The response is a new immutable record; the original is never changed. Conversations across generations, not social media threads.

### Phase 4 — Multimedia preservation

- Photographs, audio recordings, video, scanned historical documents.
- Open media format policies.
- Larger archival packages.

### Phase 5 — Experimental sealed capsules

Investigate time-lock encryption and distributed key-release mechanisms. No promise that any cryptographic network or algorithm will remain operational or secure for centuries.

### Phase 6 — Protocol decentralization

Evaluate established consensus implementations, federated publication and independently operated admission mechanisms. No new consensus mechanism unless formally specified, reviewed and tested.

### Phase 7 — Physical preservation

Investigate archival optical media, ceramic and quartz-based storage, long-term library deposits, geographically distributed offline archives and international cultural partnerships. Physical thousand-year preservation is a roadmap objective, not an MVP promise.
