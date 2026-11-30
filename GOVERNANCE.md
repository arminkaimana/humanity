# Governance

**Status:** In force since 2026-11-30 (HIP-0001). It replaces the HMP 1 governance of Witness quorums, epochs and transitions, preserved at the tag `hmp1-final`.

HUMANITY has no governing body. Nobody — including the founder, the maintainers of this repository or the operator of humanmemoryprotocol.org — can admit or remove participants, approve or erase memories, or change what is valid for everyone.

## 1. What decides what

| Question | Who decides |
| --- | --- |
| Is an event valid? | The protocol text ([HMP-2.md](docs/specification/HMP-2.md)), checked by any program, locally |
| Will a relay accept, keep or serve an event? | That relay's operator, under the policy it publishes at `/v2/info` |
| Will a Guardian keep an event? | That Guardian's operator |
| Which filter lists does a client apply? | The client's developer and, where offered, its user |
| Which keys does a reader trust for attestations? | The reader |
| Which version of the protocol runs? | Each implementer and each person running software |

## 2. Changing the protocol

Changes are proposed as Humanity Improvement Proposals ([docs/hips](docs/hips/README.md)). Anyone may write one. A HIP becomes real only when independent implementations adopt it and people run them. There is no vote that binds anyone, and no one can force an upgrade.

A protocol HIP is Final only with test vectors that pass in at least two independent implementations. Formats never change in place: a changed format is a new version with new domain separators, and existing objects keep their bytes and meaning forever.

## 3. This repository

This repository is one implementation and one place where HIPs are kept. Its maintainers decide what is merged here, under [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md). Forks are equally legitimate; copies of the specification and HIPs are as valid as the originals.

The specification ([SPECIFICATION.md](docs/specification/SPECIFICATION.md)) binds this repository's work. Removing or weakening one of its requirements needs the project operator's explicit approval, recorded in the changelog. The project operator is one participant: the operator's keys carry no authority in the protocol.

## 4. The official deployment

humanmemoryprotocol.org runs one relay and one website. Its operator sets that relay's policy (including the legal-only content check of [docs/moderation/POLICY-2.0.md](docs/moderation/POLICY-2.0.md)) and answers for it like any other operator. Its disappearance must not stop the network: other relays, Guardians and clients continue without it. This is tested by the [Independence Test](INDEPENDENCE_TEST.md).

## 5. Conduct

Project spaces follow the [Code of Conduct](CODE_OF_CONDUCT.md). It governs behavior in those spaces only; it gives no one power over the network.
