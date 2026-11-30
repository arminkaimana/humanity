# Content Policy of the Official Relay — Moderation Policy 2.0 (legal-only)

**Status:** Draft, in force on the relay at humanmemoryprotocol.org (test network `humanity-preview-3`). Not reviewed by counsel.

**Scope.** In HMP 2 moderation is not part of the protocol ([HMP-2.md](../specification/HMP-2.md) Sections 0 and 8.2). This is the policy of one relay, published at its `/v2/info`. A refusal here never affects whether a memory is valid, and other relays, Guardians and clients apply their own policies. It is implemented by `hmp2.legalOnlyContentCheck` in `packages/core` and can be switched off with `HMP2_CONTENT_CHECK = "off"`.

## 1. Principle

The relay refuses only content that is prohibited by law, and text that is personal or sensitive enough that it should not be kept by strangers forever. Everything else is accepted. The decision is fully automated; no person reads memories before they are accepted.

The policy applies to every public field of a memory: text, display name, region, context note and lineage label.

## 2. Refused everywhere (illegal)

A memory is refused when the automated check finds:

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

Refused text is not stored. The relay answers `403 illegal_content`.

## 3. Refused with a suggestion to keep it private (sensitive)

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

When a memory falls in this section, nothing is stored and the relay answers `403 sensitive_content`, suggesting that the author keep the text private: public memories are kept by strangers indefinitely, and private data never belongs in the public archive (HMP-2 Section 11). Hate content and defamation are lawful in some jurisdictions and unlawful in others; this relay does not serve them, other relays decide for themselves.

## 4. Accepted

Everything else is accepted, including opinions, criticism, strong language, grief, testimony, links and text of poor quality. Spam is limited by proof of work and rate limits, not by content rules.

## 5. Automated check

- Classifier: Llama Guard 3 8B (`@cf/meta/llama-guard-3-8b` on Cloudflare Workers AI), a dedicated safety classifier using the MLCommons hazard taxonomy. Its categories map to this policy as follows: S1, S2, S3, S4, S9, S14 → Section 2; S5, S7, S8, S10, S11, S12, S13 → Section 3; S6 (specialized advice) → Section 4. Unknown categories → Section 3.
- Rule checks for contact details, addresses, payment card and account numbers → Section 3.
- The classifier is replaceable by any implementation of the same interface, including self-hosted Llama Guard.
- Fail closed: if the classifier is unavailable or returns an unrecognized answer, nothing is accepted (`503 moderation_unavailable`), and the author is asked to try again later.
- Llama Guard 3 officially supports English, French, German, Hindi, Italian, Portuguese, Spanish and Thai. Accuracy in other languages is lower and has not been measured.

## 6. Appeals and later removal

There is no appeal, because no person reviews decisions; authors may revise and submit again. After acceptance, the relay withholds a memory when its author retracts it or when it appears in a filter list the relay applies; the relay may also withhold a memory when the law requires it, and says so with `451 withheld`.
