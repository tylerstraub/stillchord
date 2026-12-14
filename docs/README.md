# Reading guide

For the current direction, start with [First Signal](first-signal.md) and the [interoperability results](../exercises/first-signal/README.md).

For the original alpha, start with the [builder walkthrough](review.md) for the market encounter. The [proposal](proposal.md) follows that encounter from a public greeting to a freight agreement.

## Choose a question

| I want to… | Read | Inspect |
| --- | --- | --- |
| Evaluate the smallest peer exchange | [First Signal draft](first-signal.md) | [Protocol comparison](protocol-comparison.md) and [decoded examples](../examples/first-signal.json) |
| Understand what must work without the founders | [Ten principles](principles.md) | [Roadmap and outage test](../ROADMAP.md) |
| Build a compatible notice reader | [Notice profile](notice-profile.md) | [Example](../examples/market-notice.json) and [reader cases](../examples/reader-cases.json) |
| Understand authority during an outage | [Assignment guarantees](assignment.md) | [Lease rules](../src/assignment.ts) and [shared work](../src/board.ts) |
| Review private mail and escrow | [Relay trials](../exercises/relay/README.md) | [Envelope](../src/whisper.ts) and [ledger](../src/accord.ts) |
| Check the evidence | [Viability record](viability.md) | [Replays and fault tests](../exercises/README.md) |
| Run the software | [Developer guide](development.md) | [Browser](../terminal/index.html) and [tests](../test/browser.mjs) |
| Inspect the chain boundary | [Localnet procedure](localnet.md) | [Deployed bulletin](../move/beacon/sources/beacon.move) and [test-only order](../move/beacon/tests/accord_tests.move) |
| Check the setting | [Terminology audit](terminology.md) | [Story behind the name](name.md) |

## Reading the code

The TypeScript reference implementation lives in `src/`. The command-line demo, export and isolated chain tools live in `scripts/`. Browser sources live in `terminal/`. The Move package lives in `move/beacon/`. Small portable input records live in `examples/`. Each exercise keeps its scenario data and replay together. Generated files stay under the ignored `build/` directory.
