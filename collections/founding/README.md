# Founding Collection

> **HMP 2 note (2026-11-30).** In HMP 2 a collection is a signed `manifest` that anyone may publish (HMP-2 Section 4.4); it needs no curator authority. The consent process below still applies to any founding memories the project helps gather. Sections cited below refer to the HMP 1 specification preserved at tag `hmp1-final`.

Source: specification Section 41. Track H5.

## Purpose

An empty archive does not invite anyone to write. At launch, the archive must already contain a diverse, real, consented body of messages: the **Founding Collection**. The collection is a thematic grouping, not a ranking, and it never modifies the messages it references.

## What this directory contains, and what it never contains

This directory holds **process documentation only**.

It **never contains message content** — not drafts, not interview notes, not transcriptions, not examples — before the author has given consent and the message has passed normal publication. After publication, messages live in the archive, not here. A collection manifest references them by message identifier only. Consent records are private and never appear in this repository or in the public archive.

## The rule that cannot be broken

**No message in the Founding Collection is ever written, invented, paraphrased, completed, "improved" or translated by AI, and no message is fabricated, composite or impersonated.** Every message is the real words of a real, consenting person. This applies to launch content, demonstrations, screenshots and marketing as well (specification principle 29). AI agents working on this project must never write or paraphrase messages attributed to real or fictional people.

Writers may themselves choose to use AI assistance in writing their own message, as any author may; they must then declare it (`ai_assisted`), exactly as on the public form. The project and its partners never suggest or supply AI-written text.

## Consent process

1. **Invitation.** The person is invited, with explicit operator authorization for the outreach, and receives a plain-language explanation of what Humanity is.
2. **Same consent as everyone.** The person reads, or has read aloud to them in their own language, the same explanation and confirmations as every author (SPECIFICATION.md Section 6.3). Consent checkboxes are never preselected. Particular emphasis: the message will be public and may be impossible to delete.
3. **Age.** Adults only, except as the reviewed legal framework permits for minors.
4. **No pressure, no payment for content.** Participation is voluntary. Nobody is paid for what they write, and nothing about the content is suggested beyond the open invitation to write to the future.
5. **Writing.** The person writes their own message on the public form, or a partner helps (Section "Transcription").
6. **Normal pipeline.** Every message goes through the normal moderation, withdrawal window and publication. Founding contributors get no exception, no priority and no lighter review.
7. **Withdrawal.** The person receives their own receipt secret and can withdraw during the window like any author.
8. **Consent record.** A private record is kept: consent version, date, language of consent, whether consent was read aloud, partner (if any). It is stored outside the public archive and outside this repository, under documented retention rules. It contains no more personal data than needed.
9. **Inclusion.** After publication, an authorized curator adds the message identifier to the Founding Collection manifest.

## Transcription rules

For people who cannot or prefer not to type (specification Section 42.3):

1. The partner or interviewer writes down the person's own words, in their own language.
2. Light editing is limited to what is needed to turn speech into readable text (for example removing false starts) and must not change meaning, add content or merge separate statements.
3. The person reviews the final text, read back to them if needed, and approves it before submission.
4. The message is labeled `transcribed`.
5. Translations are never submitted in place of the original. A translation, if any, is separate and labeled as a translation.
6. The receipt secret and any family key sheet are handed to the person. The partner must not keep them.
7. Notes, audio and drafts used for transcription are deleted after submission according to the retention rules, unless the person explicitly asks otherwise.

## Diversity goals

The collection should reflect humanity, not the founder's personal network. Goals, to be tracked from actual published messages, not estimated:

- **Languages:** at minimum the launch languages (English, Russian, Spanish), and as many others as possible, including languages with fewer speakers and less online presence.
- **Regions:** contributors from every inhabited continent, rural and urban.
- **Ages:** a wide range of adult ages, including the very old.
- **Backgrounds:** different occupations, education levels, beliefs and life circumstances, including people without regular internet access, reached through partners.
- **Reach beyond the founder's network:** outreach through independent partner organizations (libraries, schools, museums, nonprofits), each with its own authorization.

Diversity is a goal for whom we invite, never a reason to edit or reject what someone writes.

## Collection manifest

The collection is published as a signed collection manifest (specification Section 41.3, PROTOCOL.md Section 8):

```json
{
  "protocol": "HMP",
  "version": 1,
  "type": "collection_manifest",
  "network_id": "humanity-mainnet",
  "collection_id": "identifier",
  "title": "Founding Collection",
  "description": "text",
  "curator_key_id": "key-identifier",
  "message_ids": ["sha256-hex"],
  "created_at": "RFC 3339 timestamp"
}
```

It is signed with the `HMP:COLLECTION:1` domain separator by a curator key authorized in the governance epoch, and verified with `humanity collection verify` (planned).

## Status

Not started. See [docs/human-tracks/STATUS.md](../../docs/human-tracks/STATUS.md), track H5.
