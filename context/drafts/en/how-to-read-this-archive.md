> **DRAFT — requires human editorial review before release. Drafted with AI assistance.**

# How to Read This Archive

## What this is

You are holding a copy, or part of a copy, of the **Humanity archive**: a collection of short text messages written by people who wanted to leave something for those who would live after them. Some messages are addressed to "the next generation", some to a particular future year, some to "all future generations", and some to the writer's own descendants.

The people who wrote these messages could not know who you are, what language you speak, or what tools you have. This guide assumes nothing except that you can read this text.

## The simplest way to read the messages

1. Look for a folder called `messages`. It contains plain text files named by year, for example `2027.txt`. Open any of them with any program that shows text. Each message is separated from the next, and shows its date, language, the recipient it was addressed to, and the text.
2. Look for a file whose name ends in `.html` (the **Humanity Reader**). If you have a web browser, open this file. It works without any network connection. It lets you browse by year, language and recipient, search, and check that messages have not been altered.
3. The folder `context` contains documents that explain the era in which the messages were written: calendars, units, money, technology words, and how this archive was built. Read these if a message mentions something you do not understand.

## What the messages are, and are not

- Each message is what one person (or a person helped by a scribe) chose to write. It is a voice, not a fact. The archive does not check whether what a message says is true.
- Names and places in messages are what the writer declared. They were not verified.
- Each message records whether the writer said it was written by themselves, with the help of an automated writing tool ("AI-assisted"), written down by someone else from their spoken words ("transcribed"), or did not say ("undisclosed"). This too is the writer's own declaration.
- Messages were reviewed before being added, to keep out a small set of harmful material. The rules used are kept in the archive under `governance/policies/`.
- The date of each message is the time it was received by the archive, not proof of when it was written.

## How the archive is organized

The archive is a sequence of **blocks**. Each block holds up to a thousand messages and points back to the block before it, like the pages of a bound book that each name the page before.

| Folder or file | Contents |
| -------------- | -------- |
| `genesis/genesis.json` | The founding record of the archive. Everything else is checked against it. |
| `governance/` | Records of who was authorized to add blocks, and the moderation rules used. |
| `blocks/` | The blocks, numbered from 1. Each has a header, a body with the messages, and a certificate with signatures. |
| `anchors/` | Evidence that the blocks existed by a certain date, recorded in an independent public ledger called Bitcoin. |
| `suppressions/` | Notices asking holders not to distribute certain messages, with a public reason. |
| `collections/` | Thematic selections of messages, such as the Founding Collection. |
| `context/` | Explanations of the era. |
| `snapshots/` | Lists of every file in a complete copy, with fingerprints. |
| `messages/` | Plain text files for easy reading. |
| `START_HERE.txt` | A short version of this guide. |

All files are text. Most are in a format called **JSON**: names and values in braces and quotation marks, for example `"language": "en"`. JSON files can be read with any text viewer.

## Fields of a message

| Field | Meaning |
| ----- | ------- |
| `created_at` | Time of receipt, in Coordinated Universal Time (see `calendars-and-time`). Format: year-month-day, the letter T, hours:minutes:seconds, the letter Z. |
| `language` | Language code, for example `en` English, `ru` Russian, `es` Spanish, `zh` Chinese, `ar` Arabic. |
| `author.display_name` | The name or pseudonym the writer chose, or nothing if anonymous. |
| `author.identity_type` | `anonymous`, `pseudonym`, or `self_declared_name`. |
| `author.authorship` | `human`, `ai_assisted`, `undisclosed`, or `transcribed`. |
| `origin.country` | Two-letter country code the writer chose to state, or nothing. |
| `origin.region` | A broader place description the writer chose, or nothing. |
| `recipient.type` and `recipient.year` | Who the message is addressed to. A year is symbolic; every message was public from the start. |
| `category` | A topic chosen by the writer, such as `life_lessons` or `hopes_for_the_future`. |
| `content` | The message itself. |
| `context_note` | The writer's own explanation for future readers, if any. |
| `lineage` | A family tag (see "Finding a family's messages"). |
| `author_key` | A public key, if the writer chose to sign. Messages with the same key come from the same key holder. |

## Messages that are missing

Some places in a block may contain a **redaction tombstone** instead of a message. This means the holder of this copy removed the text, usually because of a suppression notice, but kept the message's fingerprint so that the block can still be checked. The text may still exist in other copies.

## Checking that nothing was altered

Every message has an identifier computed from its exact bytes using a method called **SHA-256**, which turns any text into a 64-character fingerprint. Changing even one letter changes the fingerprint completely. The blocks contain these fingerprints, and the blocks are signed with digital signatures by a publisher and by several independent **Witnesses**.

To check:

1. Obtain the **genesis hash** (the fingerprint of `genesis/genesis.json`) from a source other than this copy: a printed record, a library, a different copy. Do not trust only the copy in your hands.
2. Use the Humanity Reader, or the verification programs included in the archive (`verifiers/`), to recompute every fingerprint and check every signature.
3. The full rules are in the protocol document (`PROTOCOL.md`) included with the archive. They are written so that a capable programmer can rebuild a verifier from them alone.

A Bitcoin timestamp shows only that a block existed by a certain time. It does not prove who wrote a message or that the message is true.

## Finding a family's messages

Some writers addressed messages to their own descendants and gave their family a **family key**: twelve words, or 32 characters of numbers and letters, usually on a printed sheet. If you have such a key, the Humanity Reader (or the program `humanity lineage find`) can compute the family's tag and find every message carrying it. Without the key, the messages are still public and readable; the key only makes them easy to find.

## If the software no longer works

The text files in `messages/` need nothing but the ability to read text. The JSON files are text too. The protocol document explains every rule needed to check the archive with whatever computers exist in your time.

## Who made this

See `how-humanity-was-built` in the `context` folder.
