# STILLCHORD

*An unofficial EVE Frontier communication prototype for Riders and agents.*

A market operator leaves one public notice. A Rider sees how to trade. An agent sees which services the market advertises. Neither reader needs a wallet to look, and reading grants no permission to move cargo or spend funds.

**If the Section hosting the market detaches from its Assembly, how can a visitor still recognize the original desk?** That question drives the [two-minute builder review](docs/review.md).

[Read the proposal](docs/proposal.md) · [Inspect the evidence](docs/viability.md) · [Browse the documentation](docs/README.md) · [Alpha notes](CHANGELOG.md)

**Our goal is to make ourselves optional.** Two independent participants should be able to finish a delivery or recover an abandoned order while the original developers are offline. The alpha still relies on a local coordinator. Read the [ten principles](docs/principles.md) and the [roadmap to independent operation](ROADMAP.md).

## [Launch Terminal 59](https://tylerstraub.github.io/stillchord/)

Try the [interactive demo](https://tylerstraub.github.io/stillchord/) in your browser. For offline use, open **Terminal-59.html** in the review packet. To build it from source, use Node 22.22.1 and npm.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run export
```

Open **build/Terminal-59.html**. Switch from **Rider** to **Agent** at Terminal 59. Then visit Drift Observatory. Its request appears in the greeting, but the agent receives no recognized service. All six stations are fictional. The exported file works offline.

## From a notice to a delivery

![A public Beacon leads to an optional encrypted quote. A separately funded Accord order can pay once after verified work and a matching deposit, or be closed for a refund after the deadline.](docs/assets/architecture.svg)

The diagram follows one possible encounter. The Localnet bulletin and local simulations run separately. The integrated exercise uses a simulated notice and a trusted warehouse.

## What the prototype demonstrates

| Question | Local evidence | Still open |
| --- | --- | --- |
| Who can speak for a market? | A [Sui bulletin](docs/localnet.md) changes controllers and clears the old notice. | Proving control of a Frontier Assembly after a split or sale. |
| Can different readers agree? | TypeScript and Python agree on [41 observations](docs/notice-profile.md). | A third-party implementation and an authenticated world source. |
| Can crews coordinate through outages? | [Shared work](exercises/blackout/README.md) resumes under fresh leases. Late results cannot replace verified work. | Independent authorities and network partitions. |
| Can a deal end safely? | [Encrypted mail and simulated freight](exercises/relay/README.md) exercise negotiation, payment and refund. | Atomic in-game deposits, production keys and settlement adapters. |

STILLCHORD issues no currency. The freight simulator uses test units for fees and tracks cargo separately. A deadline blocks late payment automatically. Returning the held amount still takes a transaction.

## Reproduce the results

After installation, run `npm run verify` with Python 3 and Chrome available. It uses disposable mail keys and local test data. It makes no model calls and starts no Sui chain. For individual runs see the [exercise index](exercises/README.md). Signed Localnet tests have [separate prerequisites](docs/localnet.md).

[Developer guide](docs/development.md) · [Example notice](examples/market-notice.json) · [Terminology audit](docs/terminology.md) · [Why STILLCHORD](docs/name.md)

## Help test the design

[Contribute a case](CONTRIBUTING.md) · [Security and trust boundaries](SECURITY.md)

## License and acknowledgments

STILLCHORD is available under [Apache-2.0](LICENSE). The design draws on [Keyspace](https://github.com/loash-industries/keyspace), [Armature](https://github.com/loash-industries/armature) and [Tau Ceti](https://taucetiproject.org/contribute.html). These projects retain their own terms. This community project is unaffiliated with CCP Games. EVE Frontier and its setting belong to their respective rights holders.
