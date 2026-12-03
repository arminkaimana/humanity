# HUMANITY verifier and reader (Python)

This folder holds a small program that checks and reads a HUMANITY archive: memories written by people for future generations, each one signed by its author, together with the records that describe and timestamp copies of them.

If you are reading this many years after it was written, this program is meant for you. It needs nothing except a Python 3 interpreter (version 3.9 or newer). It uses no outside libraries and makes no network connections. The format it checks is described in `docs/specification/HMP-2.md` (the Humanity Memory Protocol, version 2). It was written from that document as a second, independent implementation, next to the TypeScript code in `packages/protocol`.

## Files

| File | Purpose |
| ---- | ------- |
| `hmp2_verify.py` | The whole verifier and reader, in one file, with comments throughout. |
| `test_hmp2_verify.py` | Automated tests. |
| `README.md` | This document. |

## How to run it

Run the commands from the repository root. The `-I` flag tells Python to ignore environment settings and locally installed packages, so that only this file and Python's own standard library are run.

```
# Check that this program reproduces every published test vector.
python3 -I verifiers/python/hmp2_verify.py vectors tests/protocol-vectors/v2

# Verify one signed memory (or any other event). --network is optional.
python3 -I verifiers/python/hmp2_verify.py event memory.json --network humanity

# Verify a whole archive folder and print a report.
python3 -I verifiers/python/hmp2_verify.py archive tests/protocol-vectors/v2/archive

# Read the memories of an archive as plain text (only events that verify are shown).
python3 -I verifiers/python/hmp2_verify.py read tests/protocol-vectors/v2/archive

# Run the automated tests.
python3 -I -m unittest discover -s verifiers/python
```

### Exit codes

| Code | Meaning |
| ---- | ------- |
| 0 | Everything that was checked is valid. |
| 1 | Verification failure: something does not match the protocol. |
| 2 | Usage or input error: wrong arguments, a missing folder or an unreadable file. |

## What the checks prove

- **Each memory is exactly what its author's key signed.** A memory's identifier is a SHA-256 fingerprint of its exact canonical bytes, and the author's composite signature (ML-DSA-65 and Ed25519, both checked; ML-DSA verification written here from FIPS 204) covers that fingerprint. Changing a single character breaks both.
- **Each memory follows the rules** of the protocol: text length, allowed characters, Unicode normalization, valid dates, the stated proof of work, and so on.
- **A copy is what its keeper said it is.** A manifest names a set of identifiers by a Merkle root; the archive's list must match it, and every listed memory that is present must belong to the manifest's scope. Missing memories are reported, not hidden.
- **Timestamp commitments are consistent.** The identifiers committed to must match the commitment's root. The Bitcoin part (the `.ots` file) is checked separately with OpenTimestamps software; this program prints the 32-byte digest that OpenTimestamps attests.

What the checks do not prove: who the author is (a key is not an identity), that the date an author wrote is true (only a Bitcoin timestamp proves that a memory existed by a certain time), or that no other memories exist anywhere.

A **tombstone** is not a failure. It means the keeper of this copy does not hold that memory's content (the author retracted it, or the keeper chose not to keep it), while the rest of the archive can still be checked.

## Archive layout

```
hmp-archive.json                    the network this archive belongs to
events/<first 2 hex>/<id>.json      one signed event per file, exact canonical JSON
tombstones/<first 2 hex>/<id>.json  identifiers whose content is not held here
manifests/<manifest id>.ids         identifiers listed by a manifest, one per line
timestamps/<root>.json, .ids, .ots  timestamp commitments and their proofs
```

## HMP 1

The verifier for HMP 1, the earlier protocol, is preserved at the git tag `hmp1-final`. No HMP 1 network ever certified a block.
