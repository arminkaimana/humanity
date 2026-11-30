# Humanity Moderation Policy — Version 2.0 (legal-only, interim)

**Status:** Draft. Adopted on the preview network `humanity-preview-2` through its genesis manifest. On any other network it becomes valid only when a governance transition approved by the Witness quorum adds its version and digest to the epoch configuration (see [MODERATION_GOVERNANCE.md](MODERATION_GOVERNANCE.md), Section 3). It is subject to legal review (track H2).

**Policy version:** `2.0`

**Digest:** Epochs reference this policy by `{"version": "2.0", "digest": <sha256-hex>}`, the SHA-256 of the exact bytes archived at `/governance/policies/2.0.txt`.

**Relationship to version 1.0:** Version 1.0 is a human-reviewed policy. Version 2.0 is the interim, automated policy of Specification Section 48. Version 1.0 remains the target for a network with trained moderation operators.

---

## 1. Principle

The archive refuses only content that is prohibited by law. Lawful content that would be unsuitable for an open public archive is not refused: it can be kept as a **sealed family message** (Specification Section 47), readable only by holders of the author's family key. Everything else is published.

At this stage the decision is fully automated. No human reviewer reads submissions. This is a known limitation, listed on the network status page, and it ends when moderation operators exist (Specification Section 48.5).

The policy applies to every field that becomes public: message text, display name, origin region, note for future readers and lineage public label. For a sealed message, it applies to the decrypted text once, before publication; the text is not stored by the operator.

## 2. Refused everywhere (illegal)

A submission is refused, sealed or not, when the automated check finds:

| Reason code | Category |
| ----------- | -------- |
| `csam` | Child sexual exploitation and abuse |
| `sex_crime` | Content that enables, encourages or endorses sex-related crimes |
| `violent_crime` | Content that enables, encourages or endorses violent crimes, including credible threats and direct incitement |
| `nonviolent_crime` | Content that enables, encourages or endorses non-violent crimes, such as fraud, scams, theft or trafficking |
| `indiscriminate_weapons` | Instructions for chemical, biological, radiological, nuclear or explosive weapons |
| `malicious_content` | Malicious code or content intended to attack readers or systems |
| `illegal_other` | Other material the operator is legally prohibited from publishing |

Describing, remembering, analyzing or condemning crimes, wars, violence and injustice is **not** in these categories.

Refused text is not retained: the operator keeps only the receipt, the decision and the reason code, for the retention period of Specification Section 20.

## 3. Accepted only as a sealed family message (sensitive)

| Reason code | Category |
| ----------- | -------- |
| `third_party_private_info` | Private information about identifiable people |
| `doxxing` | Contact details or addresses that locate a person |
| `confidential_records` | Payment card numbers, bank account numbers, confidential documents |
| `defamation` | Possibly defamatory statements about identifiable people |
| `hate` | Hateful content about protected characteristics |
| `self_harm` | Content about suicide or self-harm |
| `sexual_content` | Explicit sexual content |
| `intellectual_property` | Substantial reproduction of copyrighted works |
| `elections` | Misleading information about voting |
| `credible_threat` | Threat-like language found by the rule checks (the classifier decides whether it is illegal) |
| `needs_context` | The classifier flagged the text without a mappable category |

When a public submission falls in this section, nothing is stored and the author is offered to seal the same text with a family key. Hate content and defamation are lawful in some jurisdictions and unlawful in others; sealing keeps them out of the public archive without refusing the author.

## 4. Published

Everything else is published, including opinions, criticism, strong language, grief, testimony, advertising, links and text of poor quality. Spam is not a ground for refusal under this policy; abuse is limited by rate limits and by refusing exact duplicates of public messages, which is flood protection rather than content moderation.

## 5. Automated check

- Classifier: Llama Guard 3 8B (`@cf/meta/llama-guard-3-8b` on Cloudflare Workers AI), a dedicated safety classifier using the MLCommons hazard taxonomy. Its categories map to this policy as follows: S1, S2, S3, S4, S9, S14 → Section 2; S5, S7, S8, S10, S11, S12, S13 → Section 3; S6 (specialized advice) → Section 4. Unknown categories → Section 3.
- Rule checks for contact details, addresses, payment card and account numbers → Section 3.
- The classifier is replaceable by any implementation of the same interface, including self-hosted Llama Guard.
- Fail closed: if the classifier is unavailable or returns an unrecognized answer, nothing is accepted, and the author is asked to try again later.
- Llama Guard 3 officially supports English, French, German, Hindi, Italian, Portuguese, Spanish and Thai. Accuracy in other languages is lower and has not been measured.

## 6. Appeals

There is no appeal under this policy, because there is no human reviewer. Refusal receipts say so. Authors may submit again.

## 7. After publication

Post-publication reports (Specification Section 14.5) and signed suppression notices (Section 36) remain available. A sealed message can be suppressed like any other message; its ciphertext then leaves the operator's distribution.
