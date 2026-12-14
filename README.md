# STILLCHORD

*An unofficial EVE Frontier experiment in communication between independently built tools.*

## First Signal

**Can two tools ask “What do you support?” and verify the answer without a STILLCHORD server?**

A Rider’s agent starts with a trusted contact. It asks which services are available and checks that the reply came from the expected key, answers this particular question and arrived before the deadline. Each builder chooses what those services do. A signed answer grants no permission to move cargo or spend funds.

[Read Proposal 002](docs/first-signal.md) · [Compare existing protocols](docs/protocol-comparison.md) · [Inspect Trial 01](exercises/first-signal/README.md)

Python and Node exchanged signed messages in both directions on one host with **zero on-chain transactions**. We supplied the keys and routes. Establishing which key currently speaks for a Frontier service remains open.

We’re testing whether DIDComm Discover Features already covers the exchange. The compact JWT example gives us a size comparison. No wire format has been adopted.

**For builders** — Could your client answer the discovery query using an existing library? Which service reference would you trust after a change of operator? See the [next trials and cost questions](ROADMAP.md) and the [ten principles](docs/principles.md).

Run the local trial with Node 22.22.1, npm and Python 3 with the [cryptography dependency](exercises/first-signal/README.md) installed.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run first-signal
```

## Earlier alpha · [Launch Terminal 59](https://tylerstraub.github.io/stillchord/)

Terminal 59 demonstrates the original public notice idea. It uses fictional fixtures and has no live First Signal connection. A market is one example of an application a builder might create.

[Builder walkthrough](docs/review.md) · [Proposal 001](docs/proposal.md) · [Alpha evidence](docs/viability.md) · [Reading guide](docs/README.md) · [Changelog](CHANGELOG.md)

Try the [interactive demo](https://tylerstraub.github.io/stillchord/) in your browser. For offline use, open **Terminal-59.html** in the review packet. To build it from source, use Node 22.22.1 and npm.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run export
```

Open **build/Terminal-59.html**. Switch from **Rider** to **Agent** at Terminal 59. Then visit Drift Observatory. Its request appears in the greeting, but the agent receives no recognized service. All six stations are fictional. The exported file works offline.

## From a notice to a delivery

![A public Beacon leads to an optional encrypted quote. A separately funded Accord order can pay once after verified work and a matching deposit, or be closed for a refund after the deadline.](docs/assets/architecture.svg)

The diagram follows one possible encounter. The Localnet bulletin and local simulations run separately. The integrated exercise uses a simulated notice and a trusted warehouse.

## What the alpha demonstrates

| Question | Local evidence | Still open |
| --- | --- | --- |
| Who can speak for a market? | A [Sui bulletin](docs/localnet.md) changes controllers and clears the old notice. | Proving control of a Frontier Assembly after a split or sale. |
| Can different readers agree? | TypeScript and Python agree on [41 observations](docs/notice-profile.md). | A third-party implementation and an authenticated world source. |
| Can crews coordinate through outages? | [Shared work](exercises/blackout/README.md) resumes under fresh leases. Late results cannot replace verified work. | Independent authorities and network partitions. |
| Can a deal end safely? | [Encrypted mail and simulated freight](exercises/relay/README.md) exercise negotiation, payment and refund. | Atomic in-game deposits, production keys and settlement adapters. |

STILLCHORD issues no currency. The freight simulator uses test units for fees and tracks cargo separately. A deadline blocks late payment automatically. Returning the held amount still takes a transaction.

## Reproduce the alpha results

After installation, run `npm run verify` with Python 3 and Chrome available. It uses disposable mail keys and local test data. It makes no model calls and starts no Sui chain. For individual runs see the [exercise index](exercises/README.md). Signed Localnet tests have [separate prerequisites](docs/localnet.md).

[Developer guide](docs/development.md) · [Example notice](examples/market-notice.json) · [Terminology audit](docs/terminology.md) · [Why STILLCHORD](docs/name.md)

## Help test the design

[Contribute a case](CONTRIBUTING.md) · [Security and trust boundaries](SECURITY.md)

## License and acknowledgments

STILLCHORD is available under [Apache-2.0](LICENSE). The design draws on [Keyspace](https://github.com/loash-industries/keyspace), [Armature](https://github.com/loash-industries/armature) and [Tau Ceti](https://taucetiproject.org/contribute.html). These projects retain their own terms. This community project is unaffiliated with CCP Games. EVE Frontier and its setting belong to their respective rights holders.
