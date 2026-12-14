# First Signal · Review guide

**0.2.0-alpha.1 · Local review candidate · 14 December 2026**

## A two-minute review

1. Open **First-Signal.html** in the extracted review packet. Select **Drift Observatory**. Its public greeting is an application example. The arrival is simulated.
2. Switch from **Rider** to **Agent**. Compare the offered services. No permission to act accompanies them.
3. Open **Builder**, select **Public greeting** and inspect the envelope. Use **Edit text**. The signature check fails and the greeting is withheld from the Rider. Start a new greeting to recover.
4. Try **Rotate key** or **Disconnect**. Notice the difference between a rejected reply and an unknown delivery outcome.
5. Open **Terminal-59.html** for the earlier public notice experiment.

Both pages work offline in a current Chrome browser. The demonstration uses ephemeral local keys and no live game or wallet. One browser supplies both parties. It cannot prove ownership of a station.

## What to review as a builder

Read the [discovery specification](../SPECIFICATION.md) and [codec instructions](../conformance/README.md). Can your implementation read a query, a positive disclosure and an empty disclosure without importing STILLCHORD? What evidence would make you trust a replacement key after the service changes hands?

| Evidence | Observed | Remaining dependency |
| --- | --- | --- |
| [External implementation](../exercises/interop/README.md) | Python exchanged signed messages with a separate Rust/WASM library. | The receiver still checks scope, time and replay. |
| [Cost](../exercises/cost/README.md) | A separate 10,000-pair codec run made no on-chain writes. A sponsor could replace another for recovery on Localnet. | Someone still funds writes. The recipient of storage rebates matters. |
| [Lights Out](../exercises/lights/README.md) | A new visitor found a known service without the listing. A returning controller could not reuse an earlier generation. | One trusted current node and a supplied reference on one machine. No independent founder-offline deployment. |
| [Player Mail](../demo/README.md) | Four real signatures, three perspectives and four simulated failures. | The greeting extension uses an in-tab exchange, with no remote inbox or private delivery. |

## Six supervised reviews

Six fresh Terra contexts received purpose-specific snapshots in separate directories. The coordinator supplied the inputs, executed tests and applied changes. These are implementation exercises. They supply no external audit or endorsement.

| Perspective | Finding | Change or evidence |
| --- | --- | --- |
| Community builder | Could a reader work from the document alone? | A 92-line Python reader received only the draft, public vectors and command contract. It passed the initial 33 hidden cases and the two added during review without changes. |
| Protocol | Encoding order and interrupted writes needed precise rules. | Added reordered protected members and equal-key rejection cases. Both peers were killed before commit, then faced three concurrent retries. Each committed a single answer. |
| Sui | Handover success left invalid changes untested. | Checked wrong controller, stale generation, malformed key, TLS pin and port. An unreachable successor stopped progress. |
| Operator | The recovery budget omitted hold creation. | Included it in the [scenario calculation](../exercises/cost/scenarios.py) and distinguished temporary principal, sponsor liquidity and gas. |
| Rider | A generic verification badge could imply game identity. | Named the local demo signature, clarified failure controls and checked the narrow layout. |
| Skeptic | Simulated outage and independent operation could be confused. | Separated trusted lookup, sponsor replacement and browser assumptions from the [open shared-network exercise](../ROADMAP.md#founder-offline-exercise). |

## What was kept small

Only one discovery question is required. A compact JWT alternative remains a comparison. No market, AI provider, registry, custom Move package or default currency is necessary to run the codec. Stateful exchanges need more than a parser. The small reader experiment excludes key custody, authority resolution, network service, durable state and user interface.

## Decision before publication

Is this narrow discovery draft useful enough to put in front of an outside builder? Are its dependencies clear? The proposed site opens Player Mail at the root and retains the original Terminal 59 page. The [charter](principles.md) remains in effect. Production use, Frontier integration and founder-independent settlement stay open.
