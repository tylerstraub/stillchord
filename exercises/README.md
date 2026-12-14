# Exercise index

Run commands from the repository root after [installation](../docs/development.md). Each replay runs locally without a model or wallet. The underlying supervised trials used separate hosted model contexts. A replay checks the recorded choices or reconstructs the scenario with synthetic inputs.

| Question | Exercise | Command |
| --- | --- | --- |
| Can two languages discover and verify a peer response? | [First Signal Trial 01](first-signal/README.md) | `npm run first-signal` (Python cryptography required) |
| Can an old notice return after handover? | [Last Light](last-light/README.md) | `npm run exercise` |
| Can another reader interpret the same records? | [Listener](../docs/notice-profile.md) | `npm run listener` |
| Which of two markets can issue a lease? | [False Dawn](false-dawn/README.md) | `npm run false-dawn` |
| Can a crew resume work after separation and reunion? | [Blackout](blackout/README.md) | `npm run blackout` |
| Can two couriers contact the same desk privately? | [Whisper](relay/README.md#whisper) | `npm run whisper` |
| Can a retry pay twice? | [Accord](relay/README.md#accord) | `npm run accord` |
| What happens if the operator disappears? | [Voyage and Reprise](relay/README.md#voyage-and-reprise) | `npm run voyage` |

For the whole offline suite use `npm run verify`. Listener requires Python 3. The browser checks require Chrome. The SQLite exercises use Node 22.22.1 and temporary private directories. Relay generates fresh local keys. See the [evidence and limits](../docs/viability.md) before interpreting the results.
