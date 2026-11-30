# Era Context Archive

> **HMP 2 note (2026-11-30).** HMP 2 does not yet define a format for Era Context releases; a future HIP will. Until then these remain drafts. Sections cited below refer to the HMP 1 specification preserved at tag `hmp1-final`.

Source: specification Section 38. The Era Context Archive explains our era to future readers. A reader centuries from now may not know what a smartphone, a social network, a time zone or a currency of our time meant. Messages without context lose their meaning.

## Status

**Everything in this directory is a draft.** No context release has been made or signed. Drafts were prepared with AI assistance and **require human editorial review before release** (specification Section 38.4).

## Layout

```
context/
  README.md                this file
  drafts/
    en/                    English drafts (first language)
    ru/                    Russian drafts (to be created by human translators and editors)
    es/                    Spanish drafts (to be created by human translators and editors)
  releases/                (future) frozen release sources, one directory per release version
```

In the archive, each release is stored under `/context/{release}/` (PROTOCOL.md Section 12) with a signed release manifest.

## Planned documents (Section 38.2)

| Document | English draft | Notes |
| -------- | ------------- | ----- |
| How to read this archive (expanded START_HERE) | [how-to-read-this-archive.md](drafts/en/how-to-read-this-archive.md) | |
| Calendars and time | [calendars-and-time.md](drafts/en/calendars-and-time.md) | |
| Languages and writing systems | Not yet drafted | Requires the actual list of languages in the archive; generate from data, not from assumptions |
| Units of measurement and currencies | [units-and-currencies.md](drafts/en/units-and-currencies.md) | |
| Glossary of technology and everyday terms | [technology-glossary.md](drafts/en/technology-glossary.md) | Extend with terms that actually appear in messages |
| Overview of daily life in the era | Not yet drafted | Must be written by human editors with sources and multiple perspectives |
| Year-by-year overview of world events | [world-overview-PLACEHOLDER.md](drafts/en/world-overview-PLACEHOLDER.md) | Placeholder only; must be written by human editors with cited sources |
| How Humanity was built, governed and financed | [how-humanity-was-built.md](drafts/en/how-humanity-was-built.md) | Operational facts to be filled from real records |

## Editorial rules

1. **Factual, neutral, timeless.** Write for a reader who knows nothing about our time. Avoid slang, current-events claims that cannot be verified, and words like "today", "recently" or "modern" without a date.
2. **Cite sources** for every claim that is not common reference knowledge, and give multiple perspectives on contested matters.
3. **No fabricated content.** Never invent statistics, quotations, events or messages. Never write, invent or paraphrase messages attributed to real or fictional people.
4. **Disclose AI assistance** in the release notes when any part was drafted with AI. AI-assisted text is allowed only with human editorial review.
5. **Plain formats.** UTF-8 Markdown or plain text. No embedded scripts, remote images or HTML that executes. The offline reader renders context documents as text or sanitized Markdown only.
6. **Date every document** with the release in which it appears.

## Release process

1. Editors (people whose keys are listed as `context_editor_keys` in the current epoch) review drafts and move approved text into a release directory.
2. The release is assigned a version (proposed: the calendar year plus a sequence number, for example `2027.1`).
3. A release manifest lists every file and its SHA-256. It is signed with the `HMP:CONTEXT:1` domain separator by at least one authorized editor (PROTOCOL.md Section 8).
4. Releases are immutable. A correction is a new release; an earlier release is never overwritten.
5. Every archive export includes **all** context releases.
6. Verification: `humanity context verify` (planned).

## Annual release

At least one context release per year describes that year, so the archive accumulates a chronicle of its own time (specification Section 38.5).

## License

Era Context Archive documents are licensed under CC BY 4.0, subject to legal review.
