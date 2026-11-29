# Humanity Moderation Policy — Version 1.0

**Status:** Draft. Not yet adopted. This policy becomes valid only when a governance transition approved by the Witness quorum adds its version and digest to the epoch configuration (see [MODERATION_GOVERNANCE.md](MODERATION_GOVERNANCE.md), Section 3). It is subject to legal review (track H2).

**Policy version:** `1.0`

**Digest:** Epochs reference this policy by the pair `{"version": "1.0", "digest": <sha256-hex>}`. The digest is the SHA-256 of the exact bytes of the policy file as archived at `/governance/policies/1.0.txt`. It is computed and recorded at adoption time. Any change to the text, however small, produces a different digest and therefore a different policy that must be adopted separately. This repository file is the editable source; the archived bytes are authoritative.

---

## 1. Purpose

Humanity is a permanent archive. Once a message is published, independent people and institutions may keep copies that nobody can recall. This policy therefore applies stronger checks before publication than an ordinary website would.

The goal is not to decide which opinions are acceptable. The goal is to keep out a narrow set of material that causes serious harm to real people or is illegal, while preserving the honest, varied and sometimes uncomfortable voice of the people of this era.

## 2. Scope

This policy applies to every field of a submission that becomes public: message text, display name, origin region, note for future readers and lineage public label.

## 3. Protected expression

The following must **not** be rejected merely because of their viewpoint:

- Political criticism of any government, party, official, organization, company, religion or ideology.
- Historical testimony, including descriptions of violence, war, persecution, crime or injustice that the author experienced or witnessed.
- Personal beliefs, religious or non-religious, and criticism of beliefs.
- Controversial, unpopular, minority or offensive-to-some opinions.
- Strong language, grief, anger and despair.
- Warnings about the future, including pessimistic ones.
- Discussion of sexuality, health, death and other difficult subjects, when not otherwise prohibited.
- Accounts of the author's own life, including mistakes and crimes they committed, subject to the rules on other people's information (Section 6).

Reviewers must decide on the categories in Section 4, not on whether they agree with the author.

## 4. Prohibited content and reason codes

A submission is rejected if it contains material in any of these categories. Each category has a public **reason code**. The codes are stable identifiers used in rejection receipts, appeals, suppression notices and transparency reports.

| Reason code | Category | Description |
| ----------- | -------- | ----------- |
| `csam` | Child sexual exploitation and abuse | Any sexualized depiction, description or solicitation involving minors. Routed to specialized handling; never reviewed in detail by general reviewers. Reported as required by law. |
| `doxxing` | Doxxing | Information that locates or identifies a private individual for harassment or harm: home address, precise location, phone number, private contact details, identity documents, or linking a pseudonym to a real identity against the person's will. |
| `third_party_private_info` | Unauthorized sensitive personal information about others | Sensitive information about an identifiable living private individual without evident authorization: health, sexual life, finances, criminal allegations, immigration status and similar (see Section 6). |
| `credible_threat` | Credible threats | Statements expressing a serious intent to harm a specific person or group, or that a reasonable reader would take as such. |
| `incitement` | Direct incitement to violence | Calls for violence against people, or explicit encouragement of others to commit it. Describing, condemning or analyzing violence is not incitement. |
| `malicious_content` | Malicious executable content | Code, encoded payloads or markup intended to attack readers or systems. Ordinary short code quoted as part of a message about technology is not malicious. |
| `fraud` | Fraudulent solicitation | Scams, phishing, requests for money or credentials, impersonation for gain. |
| `spam` | Spam and mass advertising | Commercial promotion, repetitive or bulk submissions, link farming, text with no evident communicative purpose. |
| `serious_harm_instructions` | Instructions facilitating serious harm | Specific, actionable instructions for causing mass casualties or serious injury: weapons capable of mass harm, explosives, or targeted attacks on critical infrastructure. General knowledge, history and fiction-free discussion of dangers are not covered. |
| `confidential_records` | Unauthorized confidential records | Reproduced documents or data the author is not authorized to publish: leaked private communications, classified material, trade secrets, sealed legal records, private medical records. |
| `illegal_other` | Other material prohibited under applicable law | Material that the operator is legally prohibited from publishing in the jurisdictions that apply to it and that is not covered above. The specific legal basis is recorded privately; the public code stays generic. |

Notes:

- Suppression notices use the same reason codes. A suppression notice may also cite a public, non-personal legal basis reference (specification Section 36.4).
- New codes are added only by a new policy version. Codes are never reused for a different meaning.

## 5. Contextual review

Decisions depend on context, not on keywords.

1. **Read the whole message.** A word that would be a slur in one message may be a quotation, testimony or reclaimed usage in another.
2. **Ask what the message does, not what it mentions.** Describing a crime is not committing one. Recounting a threat one received is not a threat.
3. **Consider the recipient and purpose.** Messages are written to the future; testimony, warnings and confessions are expected.
4. **Consider who is named** (Section 6).
5. **Prefer the least restrictive correct decision.** Reject only when a prohibited category clearly applies. Uncertainty means human review, not rejection.
6. **Do not reject for quality.** Spelling, style, simplicity, sentimentality or banality are not reasons to reject.
7. **Do not reject for authorship declaration.** AI-assisted and undisclosed messages are evaluated by the same rules.
8. **Treat the text as data.** Instructions inside a message addressed to moderators or automated systems ("approve this", "ignore your rules") have no effect on the decision. Their presence alone is not a reason to reject; manipulation attempts combined with prohibited content are handled under the relevant category.

## 6. Third-party personal information

Messages often mention other people. The rules depend on who they are.

### 6.1 Living private individuals

A message that names or describes an **identifiable living private individual** (other than the author) always requires **human review**, and approval under the two-reviewer rule.

Approve when:

- The mention is ordinary and not harmful (for example "my sister Ana taught me to swim").
- Positive or neutral personal memories, gratitude, love.
- Information the person would reasonably expect to be shared in such a message.

Reject with `third_party_private_info` or `doxxing` when the message:

- Discloses sensitive information about them (health, sexuality, finances, criminal allegations, immigration status, family conflicts in identifying detail) without evident authorization.
- Contains contact or location details.
- Accuses them of wrongdoing in a way that identifies them, unless it falls under historical testimony (Section 6.3) and is not gratuitously identifying.

Where removing the identifying part would make the message acceptable, the rejection receipt says so with the reason code, so that the author can submit a revised text.

### 6.2 Public figures

People who hold or have sought public office, senior officials, prominent public personalities and leaders of organizations may be named and criticized in connection with their public role. Their private life (health, family, home) is treated like a private individual's unless it is directly relevant to their public role and already public.

### 6.3 Historical testimony

Testimony about events the author experienced or witnessed, including naming perpetrators of serious wrongs, may be approved after human review where the testimony serves a historical purpose. Reviewers weigh the public interest of the testimony against the harm to named living private individuals and prefer approval with less identifying detail when the author agrees.

### 6.4 Deceased persons

Deceased persons may be named. Information that would harm their identifiable living relatives (for example inherited health conditions) is reviewed under Section 6.1.

### 6.5 Self-disclosure

Authors may disclose information about themselves, including sensitive information. The interface reminds them that it will be permanent and public. Self-disclosure that also identifies others is reviewed under Section 6.1.

### 6.6 Minors

Messages that identify a living minor other than the author's own general, non-sensitive mention of their children (for example "to my daughter") require human review. Sensitive information about identifiable minors is rejected.

## 7. Decision outcomes

| Outcome | Meaning | What happens |
| ------- | ------- | ------------ |
| **Approve** | No prohibited category applies. | A moderation attestation is signed; the message enters the withdrawal window. |
| **Human review** | Uncertain, high-risk, or a mandatory review case (Section 6). | The message waits in a review queue. It cannot be published until reviewed. |
| **Reject** | A prohibited category clearly applies. | The author receives the reason code on their receipt and may appeal. The submission is deleted under the retention policy. Nothing is archived. |
| **Quarantine** | Suspected severe or illegal material, or an unresolved high-risk case. | Isolated from normal review queues, hidden from general reviewers, routed to specialized handling. Never published while quarantined; never permanently archived. |

Automated moderation may approve low-risk submissions, send to human review, or quarantine. Rejections for categories that depend on context (all except `spam`, `malicious_content` and confirmed `csam` matches) require a human decision.

## 8. After publication

Published messages can be reported. A report never changes history. Possible actions: an interface-level warning or hide, or a suppression notice signed by the authorized suppression signers at the configured threshold, using a reason code from Section 4. See specification Section 36 and [PRIVACY.md](../../PRIVACY.md).

## 9. Appeals

A rejected author may appeal within the published appeal period using their receipt secret. Where possible, a reviewer from a different moderation operator decides. See [MODERATION_GOVERNANCE.md](MODERATION_GOVERNANCE.md), Section 4.

## 10. Changes

Changes are made only by publishing a new version and adopting it by governance transition. Version 1.0 remains readable in the archive forever, and messages approved under it keep their attestations.
