# Evidence and archive

## What ships

On 14 December 2026 the local Python and JavaScript readers each passed 43 [codec cases](../conformance/run.py). These include a 4,096-byte boundary, signed timestamp variants, duplicate names and key, audience and thread mismatches. The [exchange](../examples/trial.py) swaps roles over a shared loopback HTTPS driver. It uses separate signing keys and SQLite databases, restarting the peer processes between calls.

| Exercise | Expected result |
| --- | --- |
| Drop a committed reply and resend the original bytes | Identical cached answer |
| Send a different byte sequence with the same ID | Conflict |
| Crash before commit and race three retries | One cached desk answer and one final caller admission across two separate races |
| Remove local state or move time backward | Stop admission |
| Mix six pending questions, empty answers, duplicates, damage and crossed threads | Six final answers in 24 deliveries per caller |
| Edit a signed greeting, expire it, rotate a key or disconnect | [Player Mail](../demo/README.md) withholds unverified content |

We repeated the shuffled exercise with seeds 0, 8 and 20261215 in both directions. Each schedule passed. This is local evidence with supplied contacts, a simulated message clock and one operator. It cannot establish availability, resistance to sustained load or compatibility with an independently deployed service. [Reproduce](../QUICKSTART.md) · [Next test](../ROADMAP.md)

## What informed the design

The [previous public snapshot](https://github.com/tylerstraub/stillchord/tree/99ff93ba7f33b8ff77311d3ad5e3812854e8799c) preserves earlier source, instructions and results. Use that revision for historical links and commands.

- [Messaging standards comparison](https://github.com/tylerstraub/stillchord/blob/99ff93ba7f33b8ff77311d3ad5e3812854e8799c/docs/protocol-comparison.md) and [SDK interoperability](https://github.com/tylerstraub/stillchord/tree/99ff93ba7f33b8ff77311d3ad5e3812854e8799c/exercises/interop) informed the discovery fixture.
- [Earlier exercises](https://github.com/tylerstraub/stillchord/tree/99ff93ba7f33b8ff77311d3ad5e3812854e8799c/exercises) cover market notices, agreements, costs and authority changes. Those application rules stay outside discovery.
- Separate local research rehearsed Character authorization on an isolated chain and asynchronous encrypted replies without chain writes. Neither establishes live identity or a compatible offline transport for this draft.
- A local Walrus experiment recovered 3,122 notices from 14 Quilts. The [measured batches](quilt.csv) record local gas in MIST and storage in FROST. A simulated twelve-hour window exposed the risk of losing the only buffered copy before publication. These observations are historical data only. The preview includes no storage client, network pricing or publication guarantee.
