> **DRAFT — requires human editorial review before release. Drafted with AI assistance.**
>
> Editors: this draft describes the design as specified. Before release, replace every bracketed placeholder with facts from real records (dates, operators, costs), and remove any statement that did not turn out to be true. Do not state that anything happened unless records show it.

# How Humanity Was Built, Governed and Financed

## 1. Why it was made

Humanity was started to let people living in one era leave messages for people of later eras: for humanity in a chosen future year, for "all future generations", or for their own descendants. Its stated mission was to preserve the voice of humanity for future generations, regardless of time, borders, political systems, technological change, or the fate of its creators.

Its makers did not promise that the archive would last forever. They tried to create conditions under which each generation could keep it and pass it on.

Motto: *Built by us. Belonging to humanity. Designed to outlive us.*

## 2. What it deliberately was not

Humanity was designed in deliberate contrast to many online services of its time. It had:

- No advertising and no sale of personal data.
- No cryptocurrency, token or other speculative financial mechanism of its own.
- No likes, followers, rankings or recommendation algorithms.
- No requirement to give a name, email address or phone number.

## 3. How it was built

[Placeholder: start date of development, people and organizations involved, as they agree to be named.]

The project was designed in a written specification and developed with substantial help from AI software agents working under human direction. The specification required that every rule of the archive's format be documented openly, so that anyone could rebuild the software from the documents alone.

The archive's format is called the **Humanity Memory Protocol (HMP)**. Its main ideas:

- Each message is stored as plain UTF-8 text inside a documented JSON record, and identified by its SHA-256 fingerprint.
- Messages are grouped into numbered **blocks**, each pointing to the previous one by fingerprint.
- Each block is signed by one **publisher** and certified by a quorum of independent **Witnesses** (planned: three of four).
- Every day, the fingerprints of new blocks were to be recorded in the Bitcoin blockchain through OpenTimestamps, as independent evidence of when they existed.
- Copies were to be kept by independent **Guardians** (anyone could run one), on the IPFS and Arweave networks, and by libraries and archival institutions.
- Two independent verification programs were written in different programming languages, so that an error in one could be detected by the other.

[Placeholder: which of these were actually achieved, and when.]

## 4. How messages were reviewed

Because published messages could not be recalled, every message was reviewed before publication under a public moderation policy, first automatically and, when needed, by human reviewers working for independent **moderation operators**. The policy protected political criticism, testimony and controversial opinions, and excluded a narrow set of harmful material. Every published message carries a signed record of which operator approved it and under which version of the policy.

After approval, each writer had a **withdrawal window** (by default 72 hours) to change their mind before the message was sent to permanent storage.

## 5. How it was governed

- Authority was defined by public keys listed in numbered **governance epochs**, not by people or companies.
- Changes to the set of keys required signatures from a quorum of Witnesses and were published in the archive.
- The founder held no master key. The publisher could be replaced without the founder's or the old publisher's involvement.
- The project's ability to survive without its founders was to be tested by the **Genesis Test**: an independent team, without the founders, rebuilding the whole archive from public copies and continuing publication.

[Placeholder: list of epochs and the reasons for each transition; results of each Genesis Test, including failures.]

## 6. How it was financed

The design called for basic participation to remain free, with funding from voluntary donations, grants and partnerships with libraries and universities, and never from advertising. Funds were to be separated into a **preservation fund**, reserved for keeping the existing archive available in **Read-only Preservation Mode** (no new messages, but the archive readable, verified, replicated and deposited), and an **operations fund** for publication, moderation and development. The full cost per published message was to be published quarterly.

[Placeholder: actual funding sources, costs per message, size of the preservation fund, and years of Read-only Preservation Mode funded, from published reports.]

## 7. Limits the makers acknowledged

- The archive could not prove who wrote a message or whether it was true.
- Once published, a message could not be recalled from every copy.
- If a majority of Witnesses colluded or were lost, the archive could still be read and verified, but its rules could not guarantee continued publication.
- Long-term survival depended on people and institutions choosing to keep copies.

## 8. Sources

[Placeholder: references to the specification version, the protocol document, transparency reports, Genesis Test reports and deposit records included in this archive.]
