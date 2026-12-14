# STILLCHORD · First Signal

*An unofficial EVE Frontier experiment in communication between Riders, agents and independently built tools.*

**What do you support?** A visiting agent asks a service it has a trusted contact for. The reply names available protocols. The visitor can check who signed it, which question it answers and when it expires. An application decides what to do next.

[Review the candidate](docs/candidate.md) · [Read the draft](SPECIFICATION.md) · [Build a reader](conformance/README.md) · [Explore the trials](exercises/README.md)

## Try Player Mail

Open **First-Signal.html** in the review packet. Visit three fictional stations and switch between **Rider**, **Agent** and **Builder**. Edit the greeting after signing or rotate a key in transit. Watch which messages make it through.

The [browser demo](demo/README.md) signs public greetings in one tab. Arrivals, contacts and keys are simulated. There is no live game connection, wallet, private inbox or automatic transaction. For a source build use Node 22.22.1 and npm.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run export
```

Open **build/First-Signal.html** in a current browser with Ed25519 support. **build/Terminal-59.html** preserves the [earlier market notice](docs/review.md).

## Build a compatible reader

The [First Signal 0.1 draft](SPECIFICATION.md) narrows DIDComm Discover Features to one reproducible exchange. Run the [35 codec cases](conformance/README.md) with Python 3 and cryptography installed. The second command checks the JavaScript reader with Node. Both work offline.

```sh
python3 conformance/run.py
python3 conformance/run.py node conformance/reader.mjs
```

## What the experiments show

| Question | Evidence |
| --- | --- |
| Can we reuse existing standards? | [Trial 01](exercises/first-signal/README.md) compared three options. [Trial 02](exercises/interop/README.md) exchanged signed messages with an external DIDComm implementation. |
| Who pays for a greeting? | [Trial 03](exercises/cost/README.md) ran 10,000 local exchanges without a chain write. Publishing keys and funding recovery have separate costs. |
| Can a visitor join when the index disappears? | [Trial 04](exercises/lights/README.md) resolved a trusted contact through a local Sui node during a listing outage. Authority loss stopped new acceptance. |
| Can a Rider inspect the same information as an agent? | [Trial 05](demo/README.md) presents one signed application greeting in three views. |

**Open question.** Which key currently speaks for a Frontier service? The local exercises supply the initial trust reference. Independent operators, live world authority and founder-offline settlement remain [roadmap work](ROADMAP.md).

[Ten principles](docs/principles.md) · [Research and earlier alpha](docs/README.md) · [Developer guide](docs/development.md) · [Trust boundaries](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## License and acknowledgments

STILLCHORD is available under [Apache-2.0](LICENSE). The design draws on [Keyspace](https://github.com/loash-industries/keyspace), [Armature](https://github.com/loash-industries/armature) and [Tau Ceti](https://taucetiproject.org/contribute.html). These projects retain their own terms. This community project is unaffiliated with CCP Games. EVE Frontier and its setting belong to their respective rights holders.
