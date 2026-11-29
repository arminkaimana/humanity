# Privacy Notice

> **DRAFT — pending review by qualified legal and privacy counsel. Not legal advice. Not in force.**
> This is a plain-language draft prepared from specification Sections 20 and 36. It does not yet name a data controller, a legal basis for processing, or contact details, because the legal entity does not exist yet (track H2). It must not be shown to users as a final notice until counsel review is recorded in this document.

## The most important thing to know

**Humanity is a public, permanent archive. If your message is published, it may be impossible to delete.**

When your message is published, independent people and institutions around the world may keep copies of it. We do not control those copies. We can stop showing a message on our own website, and we can ask others to stop distributing it, but we cannot guarantee that every copy will be removed. Please do not write anything you are not comfortable being public forever.

You have a **withdrawal window** after your message is approved and before it is published. During that window you can change your mind.

## Who we are

To be completed after the legal entity is formed: name, address, contact for privacy questions, and data protection representative if required.

## What we ask for

You do not need to give us your name, email address, phone number, passport, wallet or precise location. You can write anonymously.

When you submit a message, we receive:

| What | Required? | Becomes public if published? |
| ---- | --------- | ---------------------------- |
| Your message text | Yes | Yes |
| A name or pseudonym you choose | No (you can be anonymous) | Yes |
| Language of the message | Yes | Yes |
| Country or region you choose to state | No | Yes |
| Who the message is for (for example "Humanity in 2100") | Yes | Yes |
| Category | Yes | Yes |
| Whether you wrote it yourself, with AI assistance, or prefer not to say | Yes | Yes |
| A note for future readers | No | Yes |
| A lineage tag, if you create a family key | No | Yes (the tag, not the key) |
| An author public key, if you create one | No | Yes (the public key, not the private key) |
| The time of submission | Yes (recorded automatically) | Yes |
| Confirmation that you meet the minimum age and accept the publication terms | Yes | The version of the consent text you accepted is public; your confirmation is not linked to anything else about you |

We also process, temporarily, to protect the service against abuse:

- Your IP address and technical request data, to apply rate limits and block automated abuse. We convert these into **short-lived abuse identifiers** and do not store raw IP addresses for anti-spam purposes.
- The result of a bot challenge.

## What is never put in the permanent archive

- IP addresses.
- Device fingerprints.
- Login credentials of staff and reviewers.
- Your submission receipt secret.
- Moderation notes and reviewer identities.
- Reports from other people about messages, and who made them.
- Responses from moderation service providers that may contain personal information.
- Your family key and your author private key. These are created on your device and never sent to us. **We cannot recover them if you lose them.**
- Rejected, withdrawn, unreviewed and quarantined submissions.

## How your message is reviewed

Every message is checked before publication, first automatically and, when needed, by trained human reviewers working for an authorized moderation operator. Automated tools may be provided by third-party services; the list of providers and what they receive will be published before launch. Reviewers see your message and its fields; they do not see your IP address.

The moderation policy is public: [docs/moderation/POLICY-1.0.md](docs/moderation/POLICY-1.0.md).

## How long we keep temporary data

These are the suggested initial defaults (specification Section 20). They are subject to legal review and may change; the version in force will be published.

| Data | Default retention |
| ---- | ----------------- |
| Rejected submissions | Deleted within 7 days, unless a documented legal retention requirement applies |
| Uncompleted submissions | Deleted within 14 days |
| Withdrawn submissions | Deleted under the retention policy after withdrawal (period to be set; target no longer than for rejected submissions) |
| Abuse-control identifiers | Short-lived (period to be published) |
| Operational security logs | Limited period appropriate to investigating incidents (to be published) |
| Appeal records | For the published appeal period plus the time needed to decide (to be published) |
| Consent records for the Founding Collection and partner-assisted submissions | Kept privately under documented retention rules; never published |

Once a message is published, the message itself is kept permanently in the public archive. That is the purpose of the service.

## The withdrawal window

- After your message is approved, it waits in a **withdrawal window** before it is sent to permanent archival infrastructure.
- Default: **72 hours**. The operator may configure between 24 hours and 14 days and publishes the value in force.
- During the window, your message stays only on our operational systems. It is not sent to Witnesses, IPFS, Arweave, libraries or anyone else.
- To withdraw, open your private receipt and choose "Withdraw this message". You need your receipt secret.
- After the window closes, **withdrawal is no longer possible**. Only suppression (below) is available.

## Suppression is not deletion

After publication there are three different things, and we will always tell you which one we mean:

1. **History.** The message's cryptographic identifier and fingerprint stay in the archive's history forever. They do not contain your words, but they prove that a message existed.
2. **Content copies.** The actual text held by us, by Guardians and by institutions. Each holder can remove its copy. We can publish a signed **suppression notice** asking holders not to distribute a message, for example for legal reasons. Each holder decides under its own policy whether to follow it.
3. **What a website shows.** Our website or any reader can hide a message, show a warning, or restrict access.

A suppression notice does not delete history, and it cannot reach copies held by people who choose not to follow it.

## Lineage capsules and author keys

- A **family key** lets your descendants find messages you address to them. Anyone with the key can find every message with that tag. Messages with the same tag can be linked to each other by anyone, even without the key. If you add a public label (for example a family name), everyone can read it.
- An **author key** lets you show that several messages come from the same key holder. Anyone holding your author key sheet can sign as you.

## Partner-assisted submissions

If a library, school or other partner helps you write a message, the partner must ask for your individual consent, read the consent text aloud if needed, and hand your receipt and any family key sheet to you. The partner must not keep them. A consent record is kept privately and is never published.

## Your rights

Depending on where you live, you may have rights to access, correct, delete or object to processing of personal data. Because published messages are designed to be permanent and are copied by independent holders, some of these rights work differently for published messages. How we handle such requests is described in the draft [docs/legal/ERASURE_AND_IRREVERSIBILITY.md](docs/legal/ERASURE_AND_IRREVERSIBILITY.md). The final text of this section depends on legal review.

## Children

You must meet the minimum participation age set in the legal framework. We ask you to confirm it; we do not ask for your date of birth. The minimum age is not yet set and is an open question for counsel.

## What we never do

- Sell personal data.
- Show advertising.
- Build profiles of authors or rank them.
- Ask for a cryptocurrency wallet.

## Changes to this notice

Every version of this notice will be published with its date and version number. The consent version you accepted is recorded with your message.

## Open questions for counsel

- Identity of the data controller and any joint controllers (operator, moderation operators, partners).
- Legal basis for each processing activity.
- Whether a data protection impact assessment is required (likely yes) and its content.
- International transfers to moderation providers and Witnesses.
- Final retention periods.
- Minimum participation age by jurisdiction.
- How data subject rights apply to published, independently replicated content.
