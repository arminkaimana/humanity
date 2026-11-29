> **DRAFT — prepared for review by qualified legal counsel. Not legal advice. Not reviewed.**
>
> Prepared with AI assistance. Guardians need no permission to operate (specification Section 12). This document is therefore not a gate to participation. It has two parts: plain-language considerations for anyone running a Guardian, and optional terms for Guardians that want a formal relationship with the project (for example to be listed on the dashboard or to receive sponsorship).

# Guardian Considerations and Optional Agreement

## Part A — Plain-language considerations for Guardian operators

This part is information, not legal advice. Hosting content can have legal consequences that depend on where you live and how you operate. If in doubt, consult a lawyer in your jurisdiction.

1. **You will hold public messages written by other people.** They are moderated before publication, but moderation is not perfect.
2. **You choose what you hold.** No Guardian may be required to store or serve content it is legally or ethically unwilling to hold [S§3, principle 27]. You can subscribe to the suppression feed and apply notices automatically, and you can apply your own local policy.
3. **A redacted archive still counts.** If you remove content, keep the redaction tombstone. Your copy still verifies the complete history, and the dashboard reports it as a verified redacted replica [S§36.7].
4. **Serving content publicly is different from storing it privately.** Running a public HTTPS mirror may expose your network address and may create different obligations from keeping an offline copy. Offline and private Guardians are fully supported [S§12.4].
5. **You do not need to disclose your identity** to the project to run a Guardian [S§12.4].
6. **Running a Guardian gives you no governance authority** [S§12].
7. **Notices from authorities** in your jurisdiction are addressed to you, not to the project. The project's suppression notices are signed records you may use when deciding how to respond.
8. **Keep your software authentic.** Verify release signatures; do not run code delivered by peers [S§19].
9. **Do not modify history.** Never replace verified content with unverified data. The software will refuse to do this [S§24].

## Part B — Optional Guardian terms (for listed or sponsored Guardians)

### B.1 Parties

The project's legal entity (to be formed) and the Guardian operator (an individual or organization; identity disclosed to the project only if the operator agrees).

### B.2 Guardian commitments

1. Run a Full, Mirror or Offline Guardian using authentic released software.
2. Verify every object before storing or serving it.
3. Not modify historical objects; use redaction tombstones when removing content.
4. Publish a short local policy stating which suppression notices it honors (for example "all", "distribution scope only", "per local law").
5. Report detected corruption or equivocation evidence.
6. Give reasonable notice before stopping operation, when possible, so the copy can be replaced.
7. If self-reporting health, report truthfully; independently verified availability is shown separately.

### B.3 Project commitments

1. Publish the suppression feed and protocol documentation.
2. Not ask the Guardian to install unverified software or to accept remote configuration that replaces the trusted genesis manifest.
3. Display the Guardian on the dashboard only as the Guardian chooses (pseudonym, region or not at all), and never as a "confirmed independent operator" unless independence is verified.
4. Not use sponsorship to influence what the Guardian holds.

### B.4 No authority, no exclusivity

The Guardian gains no governance, Witness or moderation authority. The arrangement is non-exclusive.

### B.5 Termination

Either party may end the arrangement at any time. Termination does not require deletion of the archive copy.

## Open questions for counsel

1. Do Guardians that serve content publicly fall under hosting-provider or intermediary regimes, and in which jurisdictions?
2. What, if anything, should the project say about liability of Guardians for hosted content?
3. Is it appropriate for the project to give Guardians a template local policy, and how to avoid that being read as legal advice?
4. Liability of the project for content stored by Guardians.
5. Whether sponsorship payments change the legal relationship.
6. Export control or sanctions issues in distributing software and archives to Guardians in some countries.
