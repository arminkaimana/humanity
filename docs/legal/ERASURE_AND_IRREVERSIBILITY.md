> **DRAFT — prepared for review by qualified legal counsel. Not legal advice. Not reviewed.**
>
> Prepared with AI assistance as neutral analysis for counsel. It describes the technical design and frames questions. It does not conclude whether the design complies with any law.

# Erasure Requests and the Irreversible Archive

## 1. The tension

Data protection laws in several jurisdictions give individuals rights to have personal data erased in certain circumstances. Humanity is designed so that published messages are replicated by independent parties and cannot be recalled, and so that the history of what was published can never be silently changed. These two facts are in tension. The design tries to reduce the tension by acting **before** publication and by separating history from content **after** publication.

## 2. Who might request erasure

1. **The author** of a message, who changed their mind.
2. **A third party** named or described in a message.
3. **A person whose words were transcribed** by a partner.
4. **A legal authority** ordering removal.

## 3. Mechanisms, in order of time

### 3.1 Before submission

- Consent text warns that publication may be irreversible [S§5.4].
- The interface discourages including other people's personal information.

### 3.2 During moderation

- Personal-information detection and mandatory human review for messages identifying living private individuals [S§36.3, POLICY-1.0.md Section 6].
- Rejected submissions are deleted within 7 days by default [S§20].

### 3.3 Withdrawal window

- After approval, the message stays only in operational storage for the withdrawal window (default 72 hours, configurable 24 hours to 14 days) [S§36.1].
- The author can withdraw with the receipt secret. Withdrawn content is deleted under the retention policy and never reaches Witnesses, IPFS, Arweave or institutions.
- **This is the only point at which complete erasure is technically possible.**

### 3.4 After publication: three layers

| Layer | Contents | Can it change? |
| ----- | -------- | -------------- |
| History | Message identifier, entry digest, block header, signatures | Never |
| Content distribution | Message bytes held by the operator, Guardians, institutions | Each holder can remove its copy, keeping a redaction tombstone |
| Interface | What a website or reader shows | Can hide, warn or restrict |

- A **suppression notice** is a signed public record asking holders not to distribute a message, with a public reason code and no personal data about the requester [S§36.4].
- A holder that removes content keeps a **redaction tombstone** with the message identifier and entry digest, so the chain still verifies [S§36.5].
- Each Guardian and institution decides which notices to honor under its own policy [S§36.4, S§36.7].

### 3.5 What remains after full suppression

Even if every holder honors a notice:

- The message identifier and entry digest remain. They are SHA-256 digests over the full message payload including a random nonce. Counsel should consider whether such digests are personal data. Technically, the content cannot be read from them; however, someone who already holds the exact payload bytes (including the nonce) can confirm that it matches.
- The suppression notice itself is public and references the message identifier.
- Copies held by parties who did not honor the notice remain.

## 4. Analysis framework for counsel

For each requester type in Section 2, counsel is asked to consider:

1. Does an erasure right apply to the operator, and on what conditions?
2. Do exemptions (for example freedom of expression, archiving in the public interest, historical research) apply, and to which actors?
3. Is the operator's ability to comply limited to its own copy and interface? How should "reasonable steps" toward other holders be understood, if such a concept applies?
4. Are independent Guardians and institutions separate controllers with their own obligations?
5. Are message identifiers, entry digests and tombstones personal data in the relevant jurisdictions?
6. Does informed consent to irreversible publication, given before publication, affect the analysis? Can consent be withdrawn after the withdrawal window, and with what effect?
7. How should requests from people named in messages be handled differently from author requests?

## 5. Proposed operational process (to be validated by counsel)

1. Receive the request through the report channel; collect only what is needed.
2. Verify, where possible, the requester's relationship to the message without collecting more personal data than necessary. Authors are usually anonymous; the receipt secret is the only author credential, and it does not survive beyond what the author keeps.
3. Assess under the moderation policy and applicable law.
4. If granted, the operator: removes content from its own distribution, replacing it with a tombstone; hides it in its interface; and, where the suppression signers agree at threshold, issues a suppression notice with a public reason code.
5. Inform the requester of what was done and, plainly, what cannot be done.
6. Count the request and outcome in the transparency report.

## 6. Open questions for counsel

1. Whether the withdrawal window, suppression and redaction together are an adequate response to erasure rights for the operator, and what else might be needed.
2. The minimum and default withdrawal window length from a legal perspective.
3. Whether digests, identifiers and suppression notices referencing a message raise data protection concerns.
4. How to describe irreversibility to users so that consent is informed.
5. Whether the operator must, may or must not forward erasure requests to Guardians and institutions, and what it may say about requesters.
6. How minors' messages should be treated when the author later requests removal as an adult.
7. Handling of conflicting requests (an author wants a message kept, a named person wants it removed).
