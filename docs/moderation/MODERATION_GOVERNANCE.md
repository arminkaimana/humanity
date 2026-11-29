# Moderation Governance

**Status:** Draft, Milestone 0. Operational form of specification Section 37, with Sections 14 and 36. Protocol formats: [PROTOCOL.md](../../PROTOCOL.md) Sections 4.2, 7.1 and 8. Authority model: [GOVERNANCE.md](../../GOVERNANCE.md).

Moderation decides what enters the memory of humanity. It is a protocol-level authority and is governed like one: authorized by public key, bound to a public policy, accountable through reports, and replaceable without the original team or the founder.

The current policy is [POLICY-1.0.md](POLICY-1.0.md).

---

## 1. Moderation operators

### 1.1 What an operator is

A moderation operator is an organization or team whose public key is listed in `moderation_operator_keys` of the current epoch. Reviewers work under an operator. The archive records only the operator's key, never reviewer identities.

### 1.2 Authorization

1. **Candidate criteria:**
   - A legal or organizational identity able to sign the moderation operator agreement (draft to be prepared under [docs/legal/LEGAL_FRAMEWORK.md](../legal/LEGAL_FRAMEWORK.md)).
   - Reviewers covering at least one launch language, with documented training (Section 7).
   - Reviewer wellbeing measures (Section 6).
   - A procedure for routing suspected illegal material to specialized handling, approved by counsel.
   - Independence: not controlled by the publisher, by any Witness operator, by another moderation operator, or by the founder. Conflicts are declared publicly.
2. **Key ceremony** per [docs/human-tracks/KEY_CEREMONY.md](../human-tracks/KEY_CEREMONY.md); `key_id` published through at least two independent channels.
3. **Test period:** at least 30 days moderating test-network submissions, with calibration results reviewed.
4. **Governance transition** adding the key to `moderation_operator_keys` (GOVERNANCE.md Section 4).

### 1.3 Minimum number

- At least two independent moderation operators SHOULD be authorized at production launch.
- If only one exists, the network health dashboard shows it as a known centralization risk.

### 1.4 Retirement and replacement

Operators are added, retired and replaced by governance transitions without the original operator or the founder. On retirement:

- Messages already in blocks keep their attestations; they remain valid under the epoch of their block.
- Approved messages not yet in a block must be re-attested by an operator authorized in the new epoch before inclusion. They do not lose their place in the queue.
- The retiring operator hands over pending appeals to another operator.
- Operational moderation records are handed over or deleted according to the retention policy and the operator agreement, never published.

---

## 2. Moderation attestations

Every published entry carries a moderation attestation (PROTOCOL.md Section 4.2):

```
{
  "operator_key_id": key_id,
  "policy_version": "1.0",
  "policy_digest": sha256-hex,
  "review_type": "automated" | "human" | "automated_and_human",
  "decided_on": "YYYY-MM-DD",
  "signature": base64url
}
```

Operational rules:

- The attestation is signed only after the final decision to approve. Rejections, quarantines and pending reviews produce no attestation.
- The signing key is held by the operator's signing service, not by reviewers and never by an AI model. Reviewers trigger signing through the review tool after an approval.
- `review_type` reflects what actually happened. A message approved by automation alone is `automated`; any human decision makes it `human` or `automated_and_human`.
- `decided_on` is a date with day granularity, to limit linkability.
- The attestation records the rules applied; it never contains reviewer identity, scores, notes or classifier output.
- Witnesses reject blocks whose entries lack a valid attestation from an operator authorized in that epoch.

---

## 3. Policy versioning and adoption

1. Policies are public, versioned documents. The text is stored in the archive at `/governance/policies/{version}.txt` (PROTOCOL.md Section 12). The repository copy is `docs/moderation/POLICY-{version}.md`.
2. The **policy digest** is the SHA-256 digest of the exact bytes of the archived policy file. Epoch configurations reference the pair `{version, digest}`. Any change of a single byte, including formatting, produces a new digest and therefore requires a new adoption.
3. **Drafting:** anyone may propose changes. Each proposal states what changes and why, with examples.
4. **Public comment:** at least 30 days.
5. **Adoption:** only by a governance transition approved by the Witness quorum, which adds `{version, digest}` to `moderation_policies`. No single operator can adopt or change a policy.
6. **In force:** operators may approve under any policy listed in the current epoch. When several are listed (during a migration), the newest is used for new decisions.
7. **Records:** every message records the policy version it was approved under (`moderation_policy_version` in the payload).
8. **Version numbers:** a change in meaning increments the minor or major version (`1.0` → `1.1`, `2.0`). Editorial corrections still require a new version number, because the digest changes.

---

## 4. Appeals

- A rejected author may appeal with the receipt secret through `POST /v1/submissions/{receipt_id}/appeal` within a published period (proposed default: 30 days after rejection; to be confirmed with counsel).
- Where available, the appeal is decided by a reviewer from a **different operator** than the one that rejected it.
- The author may add a short explanation. The message text cannot be edited in an appeal; a changed text is a new submission.
- Outcomes: upheld (rejection stands) or overturned (message approved and enters the withdrawal window).
- The author receives a public reason code from [POLICY-1.0.md](POLICY-1.0.md), not reviewer notes.
- Appeal outcomes are counted in transparency reports.
- Appeal records are kept only for the appeal period plus the time to decide, then deleted under the retention policy.

---

## 5. Capacity and cost measurement

- Measure and publish the actual cost per automatically moderated submission and per human-reviewed submission, with the method used.
- Derive daily admission quotas from measured reviewer capacity **per language**. Quotas are published.
- Distribute capacity fairly across languages; one language must not starve others. When a language has no reviewer coverage, submissions in that language that require human review queue rather than being rejected, and the queue time is published.
- No payment, donation or sponsorship may buy review priority or outcomes.
- Human moderation labor is budgeted separately from infrastructure (specification Section 18.2).

Metrics to record (from operational data, not invented):

| Metric | Unit |
| ------ | ---- |
| Submissions received | count per day, per language |
| Automated decisions | count by outcome |
| Human reviews | count, median and 95th percentile handling time |
| Queue time | median and 95th percentile, per language |
| Cost per automated decision | currency per submission, with method |
| Cost per human review | currency per submission, with method |
| Reviewer hours | per week, per language |

---

## 6. Reviewer wellbeing

- Limit exposure time to harmful content per reviewer and per shift. Each operator publishes its limits.
- Review tools hide the most severe content by default (blurred, collapsed or summarized by category) and require a deliberate action to reveal it.
- Suspected illegal material, in particular child sexual abuse material, is routed to specialized handling under a counsel-approved procedure. General reviewers are not asked to examine it in detail.
- Lawful hash-matching and industry reporting programs are used where applicable and approved by counsel.
- Rotation between queues of different severity.
- Access to support resources, and the right to step away from a queue without penalty.
- No productivity targets that push reviewers past exposure limits.

---

## 7. Reviewer program

- **Training** with documented material covering the policy, protected expression, contextual review and third-party personal information.
- **Calibration** with test sets: synthetic or properly licensed examples, never real user submissions retained beyond their retention period. Calibration results are tracked per reviewer privately and in aggregate publicly.
- **Two-reviewer approval** for borderline cases and for every message that identifies a living private individual.
- **Conflict-of-interest declarations:** a reviewer does not review a message they recognize as written by or about someone they know personally.
- **Language coverage tracking:** which languages each operator covers, published in aggregate.
- **Volunteers** are allowed under an operator's supervision, with the same training, wellbeing protections and confidentiality obligations.

---

## 8. Protection against capture

- No single operator can change policy (Section 3).
- Appeals go to a different operator where available (Section 4).
- Quarterly transparency reports (Section 9).
- Periodic independent review of a random sample of rejections for viewpoint neutrality, by reviewers not employed by the operator that decided. Results are published. Proposed frequency: at least annually, and after any policy change.
- Protected expression is explicit in the policy.
- Operators declare funding sources that could create conflicts.
- Donations and sponsorships never influence moderation (specification Section 43.5).

---

## 9. Transparency report template

Published quarterly. All figures come from actual records. If a figure is unavailable, say so; never estimate silently.

```markdown
# Moderation Transparency Report — <year> Q<n>

Network: <network_id>
Period: <start date> to <end date> (UTC)
Policy versions in force: <versions and digests>
Moderation operators authorized: <key_ids, with independence status>

## Submissions and decisions
| Decision | Count |
| -------- | ----- |
| Approved | |
| Rejected | |
| Quarantined (pending) at period end | |
| Withdrawn by author during window | |
| Expired | |

## By review type (approved)
| Review type | Count |
| ----------- | ----- |
| automated | |
| human | |
| automated_and_human | |

## Rejections by reason code
| Reason code | Count |
| ----------- | ----- |

## By language
| Language | Received | Approved | Rejected | Median queue time | p95 queue time |
| -------- | -------- | -------- | -------- | ----------------- | -------------- |

## By category
| Category | Received | Approved | Rejected |
| -------- | -------- | -------- | -------- |

## Appeals
| Outcome | Count |
| ------- | ----- |
| Upheld | |
| Overturned | |
| Pending | |
| Decided by a different operator | |

## Post-publication
| Action | Count |
| ------ | ----- |
| Reports received | |
| Suppression notices issued, by reason code | |
| Interface-level hides or warnings | |
| Law enforcement or legal requests received / complied with | |

## Capacity and cost
- Reviewer hours:
- Cost per automated decision (method):
- Cost per human review (method):
- Daily quotas per language:

## Independent neutrality review
- Date, reviewer, sample size, findings (or "not performed this quarter").

## Known problems and changes
```

---

## 10. Failure mode

If no authorized moderation operator is available:

- Publication pauses.
- Submissions queue within configured limits; beyond the limit, new submissions are refused with a clear message.
- Nothing is published without an attestation; there is no fallback to unmoderated publication.
- The archive stays readable, verifiable and replicated.
- The network status shows "publication paused — moderation unavailable".
- Recovery: an existing operator resumes, or a new operator is authorized by transition. This path is exercised in the Genesis Test ([GENESIS_TEST.md](../../GENESIS_TEST.md)).

If automated moderation is unavailable but human operators are available, submissions go to human review within capacity. The pipeline fails closed for publication in all cases.
