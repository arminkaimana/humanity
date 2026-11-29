> **DRAFT — prepared for review by qualified legal counsel. Not legal advice. Not reviewed.**
>
> Prepared with AI assistance. The plain-language text in Section 2 is a proposal for what authors would see; it is not in force. Every term, including the license in Section 2.4, is an open question for counsel (Section 4).

# Publication Terms — Draft

**Consent version:** to be assigned at adoption (recorded in each message as `consent_version`, for example `1.0`).

## 1. Purpose and design constraints

These terms govern what authors agree to when they submit a message. They must:

- Be in plain language, shown before submission, with consent checkboxes that are never preselected [S§5.4].
- Cover every acknowledgment the specification requires (Section 2.2).
- Give independent Guardians, institutions and future readers enough rights to copy, store, distribute and display messages without contacting the author, who is usually anonymous.
- Not apply the software license (Apache 2.0) to messages [S§27].
- Be versioned; each message records the version accepted.
- Be translated into each interface language, with the English text authoritative unless counsel advises otherwise.

## 2. Proposed plain-language terms

### 2.1 What Humanity is

Humanity is a public archive of messages to future generations. It is not a social network. Messages are meant to be kept for a very long time by many independent people and institutions. Nobody can guarantee that they will last forever.

### 2.2 What you acknowledge

By submitting, you confirm that you understand and agree that:

1. Your message will become **public**.
2. **Independent participants may create permanent copies** of it.
3. Your message **may be impossible to delete** after publication.
4. The original operator **may lose control** over its distribution.
5. You **must not include confidential or unauthorized personal information** about other people.
6. Your message **may be accessible to future generations indefinitely**.
7. You can **withdraw** your message during the withdrawal window shown on your receipt, using your receipt secret. After that, withdrawal is not possible.
8. You meet the **minimum participation age** (to be set by counsel).

### 2.3 What you promise

- You wrote the message, or it is your own words written down for you by a partner, or you otherwise have the right to publish it.
- Your authorship declaration (written by you, AI-assisted, undisclosed, or transcribed) is honest.
- The message does not violate the moderation policy.

### 2.4 The license you give

**Proposed (default):** You keep any copyright you have in your message. You grant everyone an **irrevocable, worldwide, royalty-free, non-exclusive license to copy, store, distribute and display your message, unmodified, as part of the Humanity archive** or of copies, exports, deposits and readers of it, including in formats and media that do not yet exist. Translations must be clearly labeled as translations and must not replace the original.

**Alternatives for counsel to evaluate (Section 4, question 1):**

- **CC0 1.0** (public domain dedication): maximum freedom for future holders; the author gives up all rights where legally possible, including uses outside the archive.
- **CC BY 4.0**: reuse allowed for any purpose with attribution; attribution is difficult for anonymous messages and may be ambiguous ("Anonymous, Humanity archive, message <id>").
- **Author's choice** between the default license and CC0 or CC BY, recorded in the payload. This would require a protocol change (new payload field), because the current payload has no license field.

### 2.5 What the operator does

- Moderates every message before publication under the public policy.
- Keeps your message only in operational storage during the withdrawal window.
- Does not sell your data, show advertising or rank authors.
- Can hide your message on its own website and can issue a signed suppression notice, but cannot remove copies held by others.

### 2.6 What happens if something goes wrong

- If your message is rejected, you see a public reason code and can appeal within the published period.
- If you later want a published message removed, you can make a request. The operator may hide it on its own website and may issue a suppression notice. Independent holders decide for themselves. See [ERASURE_AND_IRREVERSIBILITY.md](ERASURE_AND_IRREVERSIBILITY.md).

### 2.7 No guarantee

The archive is provided without guarantee of availability, permanence or accuracy. (Wording and enforceability of disclaimers to be determined by counsel.)

## 3. Partner-assisted and Founding Collection submissions

- The same terms apply. The partner reads them aloud when needed, in the author's language, and records individual consent privately [S§42.3, S§41.2].
- For transcriptions, the author reviews the final text before submission.

## 4. Open questions for counsel

1. **License choice.** Is the proposed irrevocable, worldwide, royalty-free license to copy, store, distribute and display the message as part of the archive enforceable and sufficient for independent Guardians and institutions in the relevant jurisdictions? Would CC0 or CC BY 4.0 be preferable, or an author's choice among them? Does "unmodified" adequately protect integrity while allowing format conversion, display in readers and labeled translations?
2. **Irrevocability.** Can a license be irrevocable in all relevant jurisdictions, particularly for anonymous authors? How do statutory rights to terminate or withdraw licenses interact with it?
3. **Moral rights.** How do moral rights (attribution, integrity, withdrawal where they exist) apply, and can they be waived or limited?
4. **Who is the licensee?** Everyone (a public license), the operator with a right to sublicense, or both?
5. **Third-party content.** Treatment of quotations, song lyrics or other third-party material within messages.
6. **Consent validity.** Is checkbox consent with plain-language acknowledgments sufficient for irreversible publication? Are additional steps needed (for example a confirmation step, a delay)?
7. **Minors.** Can minors accept these terms, and if not, how does guardian consent work for anonymous submissions?
8. **Consent versioning.** Can terms be changed for future messages without affecting past ones, and how should old versions be preserved?
9. **Disclaimers and liability.** Enforceability of the no-guarantee clause across jurisdictions.
10. **Governing law and disputes** for a global, anonymous service.
11. **Data protection interaction.** Whether consent under these terms is also the legal basis for processing personal data contained in messages, or whether a separate basis is needed.
