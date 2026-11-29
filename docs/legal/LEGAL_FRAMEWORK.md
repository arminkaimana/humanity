> **DRAFT — prepared for review by qualified legal counsel. Not legal advice. Not reviewed.**
>
> This document was prepared with AI assistance as working material (specification Sections 30 Agent 11, and 36.6). It contains no legal conclusions. It remains a draft until a human records counsel review in this document, with the reviewer, date and scope of review.

# Legal Framework — Overview

## Counsel review record

| Date | Reviewer | Jurisdiction(s) | Scope | Outcome |
| ---- | -------- | --------------- | ----- | ------- |
| — | Not reviewed | — | — | — |

## 1. Purpose

Humanity is a public archive designed so that published messages are copied by independent parties and cannot be recalled. That design has legal consequences that ordinary web services do not face to the same degree. This overview lists the legal questions, the project's design facts relevant to them, and the documents that address each question. It is intended to make counsel's work efficient, not to answer the questions.

## 2. Design facts relevant to legal analysis

Counsel should be able to rely on these as descriptions of the intended system (specification references in brackets):

1. Participation is anonymous by default; no email, phone, legal identity or wallet is required [S§5.4, S§20].
2. Every submission is moderated before publication against a public policy [S§14, S§37].
3. After approval, an author can withdraw during a withdrawal window (default 72 hours, configurable 24 hours to 14 days). During it, content stays only in operational storage [S§36.1].
4. After the window, the message is included in blocks certified by independent Witnesses and replicated to Guardians, IPFS, Arweave and institutions [S§9, S§11, S§40].
5. Published content cannot be recalled from independent holders. The history layer (identifiers, digests, signatures) never changes; content bytes can be removed by each holder; interfaces can hide or warn [S§36.2].
6. Signed suppression notices ask holders not to distribute specific content; each holder decides whether to honor them [S§36.4].
7. Raw IP addresses are not stored for anti-spam; short-lived abuse identifiers are used [S§14.4, S§20].
8. Rejected submissions are deleted within 7 days and uncompleted ones within 14 days by default, subject to legal review [S§20].
9. Partners (libraries, schools, museums, nonprofits) may help people submit, under individual consent [S§42.3].
10. Guardians are anyone who chooses to run the software; they need no permission [S§12].
11. No advertising, no data sale, no cryptocurrency [S§3].

## 3. Documents in this directory

| Document | Covers | Status |
| -------- | ------ | ------ |
| [PUBLICATION_TERMS.md](PUBLICATION_TERMS.md) | Terms authors accept, including the license to the archive | Draft, not reviewed |
| [ERASURE_AND_IRREVERSIBILITY.md](ERASURE_AND_IRREVERSIBILITY.md) | Erasure requests vs the irreversible archive | Draft, not reviewed |
| [GUARDIAN_AGREEMENT.md](GUARDIAN_AGREEMENT.md) | Plain-language considerations and optional terms for Guardians | Draft, not reviewed |
| [WITNESS_AGREEMENT.md](WITNESS_AGREEMENT.md) | Agreement with Witness operators | Draft, not reviewed |
| [JURISDICTION_MATRIX.md](JURISDICTION_MATRIX.md) | Jurisdictions and obligations to analyze | Draft, not reviewed |
| [../../PRIVACY.md](../../PRIVACY.md) | Plain-language privacy notice | Draft, not reviewed |

Still to be drafted (tracked in [../human-tracks/STATUS.md](../human-tracks/STATUS.md), track H2):

- Data protection impact assessment.
- Moderation operator agreement.
- Institution deposit agreement or deposit terms per institution.
- Partner agreement for assisted submission.
- Law enforcement request policy (outline in Section 8).

## 4. Legal entity

The project currently has no legal entity. The specification's long-term objective is a community-governed or nonprofit preservation organization [S§27].

Questions for counsel:

1. Which entity forms fit the mission (for example a nonprofit foundation, an association, a charitable trust, a public-benefit company), and what governance does each require?
2. Candidate jurisdictions for the entity, considering: stability of nonprofit law; protection for intermediaries and archives; data protection regime; ability to hold a restricted preservation fund and an endowment [S§43]; ability to accept international donations; cost and administrative burden.
3. How should protocol authority (Witness quorum, [GOVERNANCE.md](../../GOVERNANCE.md)) relate to the entity's board? The protocol is designed so that no single organization is necessary; the entity's statutes should not contradict this.
4. Can the entity's statutes restrict the preservation fund to Read-only Preservation Mode [S§43.2]?
5. Transfer of founder-held accounts, domains and trademarks to the entity.
6. Trademark and domain availability for the provisional names "Humanity", "Humanity Memory Protocol", "Guardians", "Witnesses" [S§2.1].

## 5. Publication terms and licensing

See [PUBLICATION_TERMS.md](PUBLICATION_TERMS.md). Core question: what license authors grant so that independent parties can copy, store, distribute and display messages indefinitely, and how that interacts with moral rights and with authors' ability to object later.

## 6. Privacy and data protection

See [PRIVACY.md](../../PRIVACY.md) and [ERASURE_AND_IRREVERSIBILITY.md](ERASURE_AND_IRREVERSIBILITY.md).

Questions for counsel:

1. Who is the controller (or equivalent role) for each processing activity: the operator, moderation operators, partners, Witnesses, Guardians?
2. Legal basis for operational processing (abuse prevention, moderation) and for permanent publication.
3. Is a data protection impact assessment required, and what must it contain?
4. Are short-lived abuse identifiers personal data, and what retention is defensible?
5. International transfers: moderation providers, Witnesses and Guardians may be in different countries.
6. Do any exemptions or special regimes for archiving in the public interest, journalism, freedom of expression or historical research apply to the archive or to particular holders, and with what conditions?

## 7. Minimum participation age and minors

The specification requires a self-declared age confirmation without collecting a birth date [S§5.4]. The Founding Collection allows minors "only as permitted by the legal framework" [S§41.2].

Questions for counsel:

1. What minimum age should apply, given that the service is global and anonymous?
2. Is self-declaration sufficient, or are additional measures required in some jurisdictions?
3. Can minors contribute through partner-assisted submission (for example in schools) with guardian consent, and how should consent be recorded?
4. How should messages written by minors who later, as adults, want them removed be handled, given irreversibility?

## 8. Notice-and-action, law enforcement requests, transparency

Outline for drafting (not yet a policy):

1. **Notice intake:** a public report form (`POST /v1/reports`) for published messages. Reports and reporter information stay outside the public archive [S§14.5].
2. **Assessment:** against the moderation policy and applicable law, by an authorized moderation operator, with counsel escalation for legal claims.
3. **Actions available:** interface-level hide or warning; operator-specific access restriction; signed suppression notice at the configured signer threshold. Never deletion of history.
4. **Notification:** where lawful, inform the author? Authors are usually anonymous and unreachable; counsel should advise whether and how notification obligations apply.
5. **Law enforcement requests:** require a valid legal process appropriate to the jurisdiction; disclose only what exists (the operator holds little personal data by design); publish counts in transparency reports where lawful; challenge overbroad requests.
6. **Transparency reporting:** quarterly counts of reports, actions, suppression notices by reason code, and legal requests [S§36.4, S§37.9].

Questions for counsel:

1. Which notice-and-action regimes apply to the operator, and to independent Guardians and institutions?
2. Required timelines and statements of reasons.
3. Whether the operator qualifies as a hosting provider or similar intermediary under relevant regimes, and what follows from that.
4. Whether gag orders or similar restrictions could prevent transparency reporting, and how to report within the law.

## 9. Mandatory reporting of illegal content

Some jurisdictions require service providers to report certain illegal content, in particular child sexual abuse material, to designated bodies. The moderation pipeline routes suspected material to specialized handling and quarantine, never to the archive [POLICY-1.0.md].

Questions for counsel:

1. Which reporting obligations apply to the operator and to each moderation operator, in which jurisdictions?
2. Preservation and handling requirements for reported material, and how they interact with the 7-day deletion default for rejected submissions.
3. Whether participation in industry hash-matching programs is lawful and appropriate [S§37.7].
4. Obligations of independent Guardians if illegal content were ever discovered in a published block, and how suppression notices and redaction tombstones support compliance.

## 10. Agreements with participants

| Agreement | Draft |
| --------- | ----- |
| Guardian (optional; Guardians need no permission) | [GUARDIAN_AGREEMENT.md](GUARDIAN_AGREEMENT.md) |
| Witness | [WITNESS_AGREEMENT.md](WITNESS_AGREEMENT.md) |
| Moderation operator | To be drafted |
| Institution | To be drafted per institution's terms |
| Partner (assisted submission) | To be drafted |

## 11. Jurisdiction and obligations matrix

See [JURISDICTION_MATRIX.md](JURISDICTION_MATRIX.md).

## 12. Launch blockers

Per specification Section 32, legal framework documents must be reviewed by qualified counsel before launch, or the absence of review is listed as a launch blocker. As of this draft, **no document has been reviewed**. Unrestricted public submissions and irreversible third-party archival must not be enabled before qualified legal and privacy review [S§14.5].
