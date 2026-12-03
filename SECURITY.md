# Security Policy

**Status:** Draft. HMP 2 is implemented; nothing has been audited. Releases are reproducible and signed with OpenSSH signatures ([docs/operations/RELEASES.md](docs/operations/RELEASES.md)); the keys allowed to sign them are listed in [RELEASE_SIGNERS](RELEASE_SIGNERS).

## Reporting a vulnerability

Report privately through GitHub: **Security › Report a vulnerability** at https://github.com/arminkaimana/humanity/security/advisories/new. Only the repository's maintainers see the report.

- Do not open a public issue for a vulnerability that could harm users, authors, relay or Guardian operators, or the integrity of the archive.
- If you cannot use GitHub, open a public issue that says only that you have a security report and asks for a private channel. Do not include details.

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
| HMP protocol version 2 (draft) | Not frozen | Protocol issues are fixed in the draft until the public network `humanity` starts |
| HMP protocol version 1 | Retired (tag `hmp1-final`) | None |

After the public network starts, HMP 2 is frozen: a flaw in it is addressed by a new protocol version (a HIP), never by changing historical objects.

## Scope

In scope:

- The protocol definition ([docs/specification/HMP-2.md](docs/specification/HMP-2.md)) and its implementations (`packages/protocol`, `verifiers/python`).
- Applications in `apps/` and packages in `packages/`.
- The `humanity` CLI in `tools/humanity-cli`.
- Infrastructure configuration in `infrastructure/`.
- Release artifacts and their signatures.
- Key-handling and publishing safeguards described in this repository, where a flaw would let someone bypass them.

Out of scope:

- Third-party services (Cloudflare, OpenTimestamps calendars, Bitcoin header sources). Report those to their operators. Tell us if the issue affects how we use them.
- Independently operated relays and Guardians not run by the project; report to their operators.
- Denial-of-service testing against production systems, social engineering of project members, and physical attacks.
- Reports that a published memory exists somewhere. That is the purpose of the archive. Relays and Guardians decide what they serve; contact their operators about content.
- Limitations already documented in [THREAT_MODEL.md](THREAT_MODEL.md) as out of scope or residual risk, unless you show they are worse than described.

## Safe harbor

The project will not pursue or support legal action against people who, in good faith:

- Test only against their own local node.
- Avoid privacy violations, destruction of data, and interruption or degradation of services.
- Do not access, modify or retain data belonging to others beyond what is necessary to demonstrate the issue, and delete it afterwards.
- Do not submit real harmful content, real personal data of others, or illegal material, even as a test.
- Report promptly through the channel above and keep details confidential until coordinated disclosure.

This statement covers only the project's own rights. It cannot authorize testing of systems owned by third parties, including independently operated relays and Guardians, and it is not legal advice.

## Key handling rules

HMP 2 has no role keys with authority over the archive. These rules apply to node keys (which sign a node's manifests and peer hints), release signing keys, and anyone advising authors about their keys.

1. **Never commit keys.** No secret key, seed, mnemonic, API token, payment credential or `.env` file with secrets is ever committed to any repository, including private ones, including in history. Secret scanning runs in CI.
2. **Never include keys in exports, logs, crash reports or archive packages.**
3. **Generate release signing keys offline or in hardware.** Exception, decided by the operator on 2026-12-03: the first two release keys were generated on the operator's computer, without a hardware token, because the launch was not to wait for one. They are to be replaced by a hardware Ed25519 key and an offline post-quantum key, announced with their fingerprints.
4. **One key, one purpose, one network.** Never reuse a key across nodes, purposes or networks (test and public).
5. **Signing keys never enter CI.** CI may build and test; signing of releases happens on operator-controlled systems.
6. **Publish fingerprints** of release keys through several independent channels before use.
7. **Backups** of keys worth keeping are encrypted, kept offline in at least two separate locations, and tested.
8. **Compromise** of an author key is announced by the author with a `key_rotation` event (HMP-2 Section 4.3); compromise of either release key with a security advisory.
9. **Author keys belong to authors.** The website and the tools create them on the author's device; the project never asks for them, never stores them and cannot recover them. Any request claiming to be from the project asking for a key file is fraudulent.
10. **Administrative accounts** (cloud, DNS, registrar, repository host) use phishing-resistant multi-factor authentication such as passkeys or hardware security keys, are not shared, and grant no protocol authority.

## Security documentation

- [THREAT_MODEL.md](THREAT_MODEL.md) — threats, mitigations and residual risks.
- [GOVERNANCE.md](GOVERNANCE.md) — how the protocol changes without an owner.
- [docs/specification/HMP-2.md](docs/specification/HMP-2.md) Section 12 — protocol threats and limits.
