# Privacy

**Status:** Plain-language description of how HMP 2 and the official deployment handle data, 2026-11-30. Not legal advice; not reviewed by counsel.

## The most important thing

**A published memory is public and may be impossible to delete.** Anyone may copy it and keep it indefinitely. A retraction asks relays and Guardians to stop serving it; it cannot force them. Do not publish anything you are not comfortable being public forever.

## What never leaves your device

- **Your secret key.** The website and the `humanity` tool create keys on your device. The website never stores a secret key; you can download it as a file if you want to keep it.
- **Unpublished memories.** A signed memory waits in your browser's storage (or in the file the tool wrote) for 24 hours. Until you publish it, it exists nowhere else. Deleting it withdraws it completely.

## What a published memory contains

Exactly what the review screen shows before signing: the text, the optional details you chose (name or pseudonym, country, region, context note), the recipient, the category, the language, the time your device stated, the proof of work, and the author's public key. Memories signed with the same key can be linked to each other; that is why a new key is used for each memory by default.

## What the official relay processes

When you publish to humanmemoryprotocol.org:

- It receives your connection and the signed memory. It stores the memory, not your network address.
- To limit abuse it counts submissions per day under a keyed hash of a transient client identifier; the key changes daily and counters expire after 48 hours.
- Memories are checked automatically by a classifier (Llama Guard on Cloudflare Workers AI) under [moderation policy 2.0](docs/moderation/POLICY-2.0.md). Refused text is not stored.
- The website sets no tracking cookies and has no accounts. Cloudflare, which hosts it, processes connection data as any host does.

Other relays and Guardians are run by other people under their own policies.

## Private data does not belong in the archive

HMP 2 carries public memories only. Private notes, family letters and conversations belong to applications that keep them on your devices and services you choose; they are never sent to strangers' Guardians. If something is private, do not publish it.

## Your choices

- Stay anonymous: use the default new key and leave optional fields empty.
- Withdraw before publication: delete the held memory.
- Retract after publication: keep your key file and publish a retraction.
- Keep your own copy: run a Guardian or export an archive.
