# Release notes

## Unreleased · First Signal · 14 December 2026

- [Proposal 002](docs/first-signal.md) separates signed capability discovery from market rules, freight and settlement. The [comparison](docs/protocol-comparison.md) considers reuse of existing standards.
- [Trial 01](exercises/first-signal/README.md) compares DIDComm, compact JWT and an A2A control. Both signed implementations now reject a genuine reply delivered against the wrong pending question.
- The [roadmap](ROADMAP.md) adds independent implementation, gas sponsorship, indexer availability, outage and public greeting trials. Terminal 59, the alpha notice format and the adopted charter remain unchanged.

## 0.1.0-alpha.1 · First review candidate

**Can a Rider and an independently written agent recognize the same market after its operator changes?** Open `Terminal-59.html` in the review packet or follow the [builder walkthrough](docs/review.md). The packet also contains the architecture diagram, example notice, reader cases and license.

- **Public notices** — One standalone Sui bulletin with controller handover and expiry. Two reader implementations agree on 41 observations.
- **Private mail** — Local encrypted messages and quotes, with replay and key rotation tests.
- **Shared work** — Temporary leases, verified completion receipts and recovery after a simulated service move.
- **Freight** — One simulated settlement asset per ledger. A matching inventory transfer pays once. A missed deadline enables a separate refund transaction.

The implementation is experimental. The notice format remains `stillchord/0.1-draft`. Existing private experiment databases have no migration path. Start with fresh fixtures. The browser demonstrates public notices only. No production keys, game inventory, real funds or live Frontier connection are required or supported.

See [verification results](docs/viability.md), [security assumptions](SECURITY.md) and [questions for builders](CONTRIBUTING.md).
