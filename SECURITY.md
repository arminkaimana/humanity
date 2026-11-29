# Security Policy

**Status:** Draft, Milestone 0. No software has been released yet.

## Reporting a vulnerability

**security contact: to be published by the project operator before launch**

Until a contact is published:

- Do not open a public issue for a vulnerability that could harm users, authors, Guardians, Witnesses or the integrity of the archive.
- If the repository host offers private vulnerability reporting, use it.
- Otherwise, open a public issue that says only that you have a security report and asks for a private channel. Do not include details.

Please include:

- What is affected (component, file, protocol section, version or commit).
- Steps to reproduce, or a proof of concept.
- Impact as you understand it.
- Whether the issue is already public or being exploited.
- How you would like to be credited, or that you prefer not to be.

Never include real personal data, real messages from other people, or secret keys in a report. Use test data.

## What to expect

These are targets, not guarantees, while the project has no dedicated security staff:

- Acknowledgment within 7 days.
- An initial assessment within 21 days.
- Coordinated disclosure: we ask for up to 90 days to release a fix before public disclosure, and we will agree on a different timeline if the issue is being actively exploited or a fix needs more time.
- Credit in the release notes and security advisory unless you prefer to remain anonymous.

There is no bug bounty program at this time. The project does not pay for reports in cryptocurrency or tokens.

## Supported versions

| Version | Status | Security fixes |
| ------- | ------ | -------------- |
| Unreleased development branch | Pre-release | Yes, on the main development branch |
| HMP protocol version 1 (draft) | Not frozen | Protocol issues are fixed in the draft until the production genesis manifest is published |

After the first release this table will list each release line and its end of support. After the production genesis manifest is published, protocol version 1 is frozen: a flaw in it is addressed by a new protocol version, never by changing historical objects.

## Scope

In scope:

- The protocol definition ([PROTOCOL.md](PROTOCOL.md)) and its reference implementations (`packages/protocol`, `verifiers/python`).
- Applications in `apps/` and packages in `packages/`.
- The `humanity` CLI in `tools/humanity-cli`.
- The offline Humanity Reader.
- Infrastructure configuration in `infrastructure/`.
- Release artifacts and their signatures.
- Governance and key-handling procedures described in this repository, where a flaw would let someone bypass them.

Out of scope:

- Third-party services (Cloudflare, IPFS gateways, Arweave, OpenTimestamps calendars, institutions). Report those to their operators. Tell us if the issue affects how we use them.
- Independently operated Guardians, Witnesses or mirrors not run by the project; report to their operators.
- Denial-of-service testing against production systems, social engineering of project members, and physical attacks.
- Reports that a published message exists in the archive. That is the purpose of the archive. Use the content report process for content concerns.
- Limitations already documented in [THREAT_MODEL.md](THREAT_MODEL.md) as out of scope or residual risk, unless you show they are worse than described.

## Safe harbor

The project will not pursue or support legal action against people who, in good faith:

- Test only against their own local deployment or an explicitly designated test network.
- Avoid privacy violations, destruction of data, and interruption or degradation of services.
- Do not access, modify or retain data belonging to others beyond what is necessary to demonstrate the issue, and delete it afterwards.
- Do not submit real harmful content, real personal data of others, or illegal material, even as a test.
- Report promptly through the channel above and keep details confidential until coordinated disclosure.

This statement covers only the project's own rights. It cannot authorize testing of systems owned by third parties, including independently operated Guardians and Witnesses, and it is not legal advice. It will be reviewed by counsel before launch (track H2).

## Key handling rules

These rules apply to everyone who holds or handles any HMP role key: publisher, Witness, moderation operator, suppression signer, curator, context editor, partner approver, and release signing keys.

1. **Never commit keys.** No secret key, seed, mnemonic, API token, payment credential or `.env` file with secrets is ever committed to any repository, including private ones, including in history. Secret scanning runs in CI.
2. **Never include keys in exports, logs, crash reports or archive packages.**
3. **Generate keys offline or in hardware.** Follow [docs/human-tracks/KEY_CEREMONY.md](docs/human-tracks/KEY_CEREMONY.md).
4. **One key, one role, one environment.** Never reuse a key across roles (for example publisher and Witness) or across networks (test and production).
5. **No quorum in one place.** Witness keys of one epoch must never be stored in the same cloud account, the same machine, or with the same person.
6. **Signing keys never enter CI.** CI may build and test; signing of blocks, transitions and releases happens on operator-controlled systems.
7. **Publish fingerprints.** Every public key's `key_id` is published through multiple independent channels before it is used.
8. **Backups** are encrypted, kept offline in at least two separate locations, and tested.
9. **Rotation** happens through governance transitions ([GOVERNANCE.md](GOVERNANCE.md)), at least when a holder leaves, when hardware is replaced, and when compromise is suspected.
10. **Compromise** is reported immediately to the other key holders of the same epoch and through the security contact. The key is removed by a transition and an incident report is published.
11. **Author keys and family keys belong to users.** The project never asks for them, never stores them and cannot recover them. Any request claiming to be from the project asking for a family key or author key sheet is fraudulent.
12. **Administrative accounts** (cloud, DNS, registrar, repository host) use phishing-resistant multi-factor authentication such as passkeys or hardware security keys, are not shared, and grant no protocol authority.

## Security documentation

- [THREAT_MODEL.md](THREAT_MODEL.md) — threats, mitigations and residual risks.
- [GOVERNANCE.md](GOVERNANCE.md) — authority, succession, emergencies.
- [docs/human-tracks/KEY_CEREMONY.md](docs/human-tracks/KEY_CEREMONY.md) — key generation, publication, backup, rotation, compromise.
