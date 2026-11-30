# HUMANITY archive verifier (Python)

This folder holds a small program that checks a HUMANITY archive: a collection
of messages written by people for future generations, together with the
cryptographic records that show the messages have not been changed.

If you are reading this many years after it was written, this program is meant
for you. It needs nothing except a Python 3 interpreter (version 3.9 or newer).
It uses no outside libraries and makes no network connections. The format it
checks is described in `PROTOCOL.md` at the root of the repository (the
Humanity Memory Protocol, HMP, version 1). This program was written from that
document as a second, independent implementation, next to the original
TypeScript code in `packages/protocol`.

## Files

| File | Purpose |
| ---- | ------- |
| `humanity_verify.py` | The whole verifier, in one file, with comments throughout. |
| `bip39-english.txt` | The 2048-word BIP-39 English word list. Only used to decode 12-word family keys. |
| `test_humanity_verify.py` | Automated tests. |
| `hmp2_verify.py` | Verifier for HMP version 2 (`docs/specification/HMP-2.md`): signed events, sets, timestamp commitments and archives. Uses the shared building blocks of `humanity_verify.py`. |
| `test_hmp2_verify.py` | Automated tests for the HMP 2 verifier. |
| `README.md` | This document. |

## How to run it

Run the commands from the repository root. The `-I` flag tells Python to ignore
environment settings and locally installed packages, so that only this file and
Python's own standard library are run.

```
# Check that this program reproduces every published test vector.
python3 -I verifiers/python/humanity_verify.py vectors tests/protocol-vectors

# HMP version 2: vectors, one signed event, an archive directory.
python3 -I verifiers/python/hmp2_verify.py vectors tests/protocol-vectors/v2
python3 -I verifiers/python/hmp2_verify.py event event.json --network humanity
python3 -I verifiers/python/hmp2_verify.py archive tests/protocol-vectors/v2/archive

# Verify a whole archive. Give the genesis hash you obtained independently.
python3 -I verifiers/python/humanity_verify.py archive tests/protocol-vectors/archive \
    --genesis-hash 17672eb8b36b4a4ba6913c6684f48f4c8a5ba9d8d013defdf86ebcd94d37c979

# Verify one message certificate (a self-contained proof for one message).
python3 -I verifiers/python/humanity_verify.py certificate tests/protocol-vectors/certificate.json \
    --genesis-hash 17672eb8b36b4a4ba6913c6684f48f4c8a5ba9d8d013defdf86ebcd94d37c979

# Compute a family's lineage tag from its 12-word family key (or --hex).
python3 -I verifiers/python/humanity_verify.py lineage-tag --network humanity-test \
    --words "abandon math mimic master filter design carbon crystal rookie group knife young"

# Print the messages of an archive as plain text.
python3 -I verifiers/python/humanity_verify.py read tests/protocol-vectors/archive

# Run the automated tests.
python3 -I -m unittest discover -s verifiers/python
```

The genesis hash shown above belongs to the test network only. For the real
archive, use the genesis hash published in places you trust, such as printed
copies, libraries or several independent websites.

### Exit codes

| Code | Meaning |
| ---- | ------- |
| 0 | Everything that was checked is valid. |
| 1 | Verification failure: something does not match the protocol, or the genesis hash differs from the one you gave. |
| 2 | Usage or input error: wrong arguments, missing files, or an input file (genesis, governance, certificate) that is not valid protocol JSON. |

A block file that cannot be parsed is reported inside the archive report (issue
code `block_unreadable`, exit code 1), so that one damaged file does not hide
the state of the rest of the archive.

### Archive layouts

The `archive` and `read` commands understand two folder layouts:

1. The layout of the test vectors: `genesis.json`, `governance.json` and
   `blocks/<height>.json`, where each block file holds `header`, `body` and
   `certificate`.
2. The layout of PROTOCOL.md Section 12: `genesis/genesis.json`,
   `governance/<epoch>/transition.json` (one file per governance change) and
   `blocks/<height>/<block hash>/header.json`, `body.json`, `certificate.json`.

Blocks are read one at a time, so archives of any size can be checked.

## What the checks prove

The **genesis hash** is the root of all trust. It is a fingerprint of the
genesis manifest, the founding document of the archive, which names the keys
that may publish and witness blocks. Every other check is relative to it. If you
do not compare it with a value you obtained independently, the program can only
tell you that the archive is consistent with itself, not that it is the real one.

When the `archive` command reports `"ok": true` and `"trusted_genesis": true`,
this has been shown:

- **No message was altered.** Each message's identifier is a SHA-256
  fingerprint of its exact bytes. The identifiers are combined into a Merkle
  root and a body hash in each block header, and each header is fingerprinted
  into a block hash. Changing a single character anywhere breaks these.
- **No message was removed, inserted or reordered unnoticed.** Each block names
  the hash of the previous block, and message sequence numbers continue without
  gaps from block to block.
- **The blocks were approved by the keys named in the genesis manifest** or by
  their properly appointed successors. The publisher signed each block, and at
  least the required number (the quorum) of independent witnesses also signed it.
- **Changes of keys followed the rules.** Each governance transition was
  approved by a quorum of the previous witnesses, and every newly added key
  agreed to its role. The transitions form an unbroken chain from the genesis.
- **Each message passed the archive's rules** (text length, allowed characters,
  Unicode normalization, valid dates and so on) and carries a valid moderation
  signature from an authorized operator. Messages with an author key carry a
  valid signature from that key.

A **redaction tombstone** is not a failure. It means that the holder of this
copy removed the message text, while keeping its fingerprints so that the rest
of the archive can still be verified. The report lists such messages under
`content_unavailable`; another copy of the archive may still contain them.

## What the checks do not prove

- **They do not prove that a message is true**, or that its author is who they
  claim to be. Display names are self-declared. An author key only shows that
  the same key signed the message.
- **They do not prove when a message was written.** Dates inside messages are
  stated by the submission software. The optional OpenTimestamps proofs in
  message certificates can show that a block existed no later than a certain
  Bitcoin block; checking those `.ots` proofs needs OpenTimestamps software and
  is not done by this program.
- **They do not prove that the archive is complete** beyond its last block. A
  copy that simply ends early still verifies; compare the head height and head
  hash with other copies.
- **They cannot protect against keys that were stolen** and used according to
  the rules, or against a fake genesis manifest if you accept its hash without
  checking it independently.
- **Lineage tags do not reveal anything by themselves.** A lineage tag links
  messages written by the same family. Only someone who knows the 12-word
  family key can compute the tag and so recognize the connection.

## Notes for maintainers

- Signature checking (Ed25519) is written out in pure Python, adapted from the
  reference code in RFC 8032 Section 6. It is slow compared to compiled
  libraries, about 3 milliseconds per signature on a 2020s laptop, which is fine: the test
  archive verifies in well under a second, and a million messages take on the
  order of an hour. It verifies strictly: non-canonical encodings and
  out-of-range values are rejected, and the check used is the cofactorless
  equation `[S]B = R + [k]A`. It never signs anything and is not constant time;
  do not reuse it for signing.
- JSON is parsed with Python's `json` module plus hooks that enforce the HMP
  rules (no duplicate keys, integers only, no unpaired surrogates). The
  canonical form (RFC 8785) is produced by code in this file, not by `json.dumps`.
- Unicode normalization (NFC) is checked with Python's `unicodedata` module.
  Unicode's stability policy guarantees that the normalization of a character
  never changes once the character exists. A character that is newer than
  the Unicode version built into your Python, however, may be judged
  differently than by newer software. If a message is rejected only with
  `not_nfc`, try a newer Python before concluding that it was altered.
- `bip39-english.txt` was extracted from the npm package `@scure/bip39`
  version 2.4.0 (`wordlists/english.js`), installed in this repository's
  `node_modules`. The list is the standard English word list of BIP-39. The
  program checks its SHA-256 fingerprint on load
  (`2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda` for the
  2048 words, one per line), which equals the canonical `english.txt` of the
  BIP-39 repository.

### License of the word list (MIT)

```
The MIT License (MIT)

Copyright (c) 2022 Patricio Palladino, Paul Miller (paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

### Ed25519 code attribution

The Ed25519 functions are adapted from RFC 8032 Section 6 (S. Josefsson and
I. Liusvaara, 2017). That code is an IETF Code Component, Copyright (c) 2017
IETF Trust and the persons identified as the document authors, licensed under
the Simplified BSD License.

## License

The verifier and its tests are licensed under the Apache License, Version 2.0,
like the rest of the HUMANITY project. The word list keeps its MIT license.
