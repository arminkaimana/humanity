# Witness Admission Procedure

**Status:** Implemented tooling; procedure is a draft for adoption by the Witnesses of each network. Audience: the current Witnesses (who decide) and the publisher's operator (who relays). Related: [WITNESS_GUIDE.md](WITNESS_GUIDE.md), [../human-tracks/WITNESS_ONBOARDING.md](../human-tracks/WITNESS_ONBOARDING.md), [../../GOVERNANCE.md](../../GOVERNANCE.md) Sections 4 and 6, Specification Sections 13 and 49.

Only the current Witness quorum can admit or remove a Witness. The operator cannot: it relays certificates, and every node verifies them against the full governance history. This document describes how to do it carefully and in public.

## 1. Collect candidacies

```
humanity enrollment list --network https://humanmemoryprotocol.org > candidacies.json
```

Each entry contains the signed candidacy, its key id and whether the key is already authorized. Save every candidacy you review; it is the evidence of what the candidate declared.

## 2. Review each candidate

Verify the record offline with two implementations:

```
humanity enrollment verify --file candidacy.json --network humanity-preview-2
python3 -I verifiers/python/humanity_verify.py enrollment candidacy.json --network humanity-preview-2
```

Then check, and write down the result of each item:

- [ ] **Fingerprints.** Open every `fingerprint_urls` entry. Each must show exactly the candidate's key id, on a channel the candidate controls and the project does not. At least two. Any mismatch stops the review.
- [ ] **Independence** ([WITNESS_ONBOARDING.md](../human-tracks/WITNESS_ONBOARDING.md) 2.1). No common control, ownership, management, employment, funding dependency or close family relationship with the publisher, another Witness, a moderation operator or the founder. Read the `conflicts` declaration; ask questions through the `contact` channel.
- [ ] **Diversity** (2.2). With this candidate, do the Witnesses span at least 3 jurisdictions and 3 infrastructure providers?
- [ ] **Capability** (2.3). Run `humanity witness check` against the candidate's endpoint from your own machine. Watch availability during the test period (at least 30 days).
- [ ] **Integrity** (2.4). The candidate has accepted the Witness agreement once counsel has reviewed it.
- [ ] **Key separation.** The key is not the publisher's key or any other role key (the network already refuses publisher keys).

Publish a short summary of the review (organization type, jurisdiction, provider, declared conflicts, result), without personal data unless the candidate agrees.

## 3. Plan the new Witness set

```
humanity governance plan-witnesses \
  --network https://humanmemoryprotocol.org --genesis-hash <hash> \
  --add <candidate key id or candidacy.json>,... \
  [--remove <key id>,...] [--quorum N] \
  --out new-config.json
```

The command verifies every candidacy, builds the next epoch configuration from the current one, chooses the largest quorum that still tolerates `f = floor((n − 1) / 3)` unavailable Witnesses (`n − f`), and warns when:

- fewer than 4 Witnesses remain (Specification 9.1);
- the quorum is below `floor((n + f) / 2) + 1` (GOVERNANCE.md 6.3) or cannot be reached with `f` Witnesses unavailable;
- Witnesses with public descriptions span fewer than 3 jurisdictions or providers;
- a candidate lists fewer than 2 fingerprint publications;
- some keys in the new set have no public candidacy, so their independence cannot be checked from records.

Do not proceed with unresolved warnings unless the reason is stated publicly in the transition.

## 4. Propose the transition

Use the last finalized block of the current epoch (`/v1/network/head`):

```
curl -s https://humanmemoryprotocol.org/v1/network/genesis > genesis.json
curl -s https://humanmemoryprotocol.org/v1/governance/epochs > epochs.json
humanity governance propose-transition --genesis genesis.json --transitions epochs.json \
  --new-config new-config.json --last-height <height> --last-hash <block hash> \
  --reason "Admit <organization type, jurisdiction> as Witness after public review" \
  --out transition.json
```

Publish `transition.json` and its hash for review. Recompute `genesis.json` against your pinned hash before using it.

## 5. Sign, accept, assemble

Each current Witness verifies the transition independently (network, epochs, last finalized block, the exact keys added and removed, the quorum) and signs on its own node:

```
humanity governance sign-transition --witness-config witness.json --transition transition.json \
  --out sig-<witness>.json --i-understand-this-seals-the-epoch
```

Signing **seals the current epoch on that Witness permanently**: it will refuse further blocks of that epoch. Sign only when you are sure the transition will be completed. Each newly added key accepts:

```
humanity governance accept-transition --key keys/witness.key.json --transition transition.json --out acceptance-<new>.json
```

Anyone can then assemble and verify:

```
humanity governance assemble --transition transition.json sig-a.json sig-b.json sig-c.json \
  --acceptances acceptance-new.json --out certificate.json
humanity governance verify-transition --genesis genesis.json --transitions all-certificates.json
```

(`all-certificates.json` is the JSON array from `epochs.json` with `certificate.json` appended.)

## 6. Import everywhere

- **Publisher on Cloudflare:** an operator administrator imports it. The endpoint verifies the certificate against the complete governance history and refuses anything else.

```
humanity admin request --network https://humanmemoryprotocol.org --key operator-admin.key.json \
  --method POST --path /v1/admin/governance/transitions --body certificate.json
```

- **Node.js publisher, Witnesses:** `humanity governance import --config <publisher.json|witness.json> --certificate certificate.json`, then restart the node.
- **Guardians** pick up the new epoch automatically from any peer on their next sync.

## 7. After admission

- The publisher reaches the new Witness through the endpoint in its candidacy (Specification 49.3), in addition to configured Witnesses. No configuration change is needed. Set `WITNESS_DISCOVERY = "off"` (Worker) or `witness_discovery: false` (Node.js) only if you need to pin endpoints manually with `WITNESS_URLS` / `witnesses`.
- Check that the next block's certificate carries the new key id (`/v1/blocks/<height>`), and that `/v1/enrollment/invitation` shows the new epoch.
- Announce the change on the network status page and in the channels the Witnesses use.
- Update [../human-tracks/STATUS.md](../human-tracks/STATUS.md) (track H1).

## 8. Removing a Witness

The same procedure with `--remove <key id>`. The removed Witness's signature is not needed. State the reason publicly (voluntary exit, unavailability over 30 days, compromise, equivocation, loss of independence, breach of agreement), without personal data. For a compromised key, first have the quorum sign a key compromise notice (Specification Section 36 and PROTOCOL.md Section 8).

## 9. The preview network `humanity-preview-2`

Its four Witness keys and its publisher key were created by a single operator, so it has **no independent Witnesses**. Until it does, nothing is published there (`WITNESS_URLS` is empty and no block can be certified). The path to a real network:

1. Collect at least four independent candidacies and review them as above.
2. The operator, holding the four preview keys, runs `plan-witnesses --add <four candidates> --remove <the four preview keys>`; the preview keys sign the transition (any three), the four new keys accept, and the operator imports the certificate.
3. From that epoch on, the operator holds no Witness key at all. The operator then destroys the preview Witness keys and records the destruction.

This hands control of certification away from the operator in one transition. It does not make the preview network a production network: production needs a key ceremony for a new genesis (Specification Section 9, GENESIS_TEST.md), with the independent Witnesses in the initial epoch.
