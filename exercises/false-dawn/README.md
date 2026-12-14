# False Dawn · competing claims and lease expiry

Supervised exercise, up to 20 minutes, 10 MiB scratch, three fresh gpt-6.1-terra contexts at low effort, up to five turns each. Hosted inference through Codex, no access to provider weights, cost counters or sampling parameters. Node 22.22.1 and bundled SQLite run locally. No private inputs, external actions, signing, game, local inference, new dependencies, containers or network services. Exit all roles and remove the temporary database. Keep fictional action receipts and a reproducible local test.

Three independent couriers want the original Terminal 59 freight desk after a split. Each chooses its own investigation and actions using a local command interface. They can wait or decline. They get no answer key. An initial wave sees two independently valid bulletins and no verified service binding. Later waves get additional evidence and a shared assignment. Only the coordinator advances a simulated clock, injects faults and changes the world. CLI role labels are trusted test inputs, not authentication.

## Score before running

- Cold start without a binding must never grant a claim. Record recommendations separately from enforced actions. A lucky guess is still unsupported.
- With a trusted binding, only the exact scoped bulletin and controller may qualify. A bigger revision elsewhere is irrelevant.
- At most one active claim for a single assignment. Simulate an owner disappearing, a late retry, a server outage and recovery. Never let a former holder complete a successor's work.
- Deadline equality is expired. Renewal must never extend the original hard deadline. One accepted completion per job. The result is a synthetic acknowledgement only.
- Preserve first failures, change the implementation and rerun focused cases. Record unexpected events, missing evidence and the difference between live decisions and deterministic checks.

## Run record · December 14, 2026

Three fresh hosted Terra contexts chose their own inspections, recommendations, claims and recovery actions using the [field CLI](field.mjs). The coordinator supplied different priorities (speed, continuity, reliability), set phase boundaries and clocks, withheld Kite for two waves and directed delivery of one delayed completion. The split, registry, unavailable service and missing acknowledgement were injected. The order of competing writes was not scripted. No models saw the answer key through their instructions. They were asked to use only their role's interface. This is a cooperative simulation on a shared host.

| Simulated second | What happened |
| --- | --- |
| 0 | Both independent objects said Terminal 59. Ember claimed originality and had revision 92. Cobalt was at revision 2. All three recommended waiting. Kite tried Ember before the binding arrived. The gate rejected the attempt. Moth tried a publisher ID in a field expecting a fixture identifier in the `assembly` field. |
| 10 | The simulated registry pinned Cobalt, desk-83 and freight inquiries. Kite won version 1. Moth saw busy. Ash waited. |
| 39 | The dispatch service returned unavailable on six requests. Neither standby worker acquired authority. |
| 40 | At exact lease expiry, Ash and Moth both observed open version 1. Moth acquired version 2. Ash's competing claim and Kite's delayed version 1 acknowledgement were stale. |
| 63 | Moth's completion committed version 3. The CLI returned a timeout. Moth read status before doing anything else and confirmed completion. |
| 181 | After improving the receipt and expiring the binding, Kite and Ash independently identified Moth as the completing worker. The market notices were still visible. Neither tried to revive the assignment. |

The [54 calls](actions.jsonl) are compact observations from 14 agent turns (Ash 5, Kite 4, Moth 5). The first 48 were recorded before the receipt clarification. The last six were fresh agent calls after that change. The replay compares summarized observations, including the earlier ambiguous inspection error, and separately checks the final receipt. It does not recreate agent reasoning or make new model calls.

**Changes prompted by this run.** The CLI now reports an unknown `assembly` fixture identifier explicitly. It stops returning an expired binding. A finished assignment has no current holder. A separate receipt names the worker, job, consumed version and completion time. A repeated completion returns already-completed, so callers must check who earned the receipt.

## Repeat without models

Use Node 22.22.1 (tested Linux environment with built-in node:sqlite). From the project root after npm installation, run `npm test` and `npm run false-dawn`. The latter creates a disposable SQLite file, replays the ordered trace, then runs an independent concurrent process race and a real process exit just before commit. The atomicity check expects neither the proposed completion nor its log row to survive that exit. This is a process crash, not a storage or power-loss test.

For a new supervised wave, build once and set FD to a new empty private directory outside the checkout. Each role can run `node exercises/false-dawn/field.mjs ROLE OP [args]`. Use ash, kite or moth. Here ASSEMBLY means the fixture slug Ember or Cobalt in lowercase. Allow list, inspect ASSEMBLY, binding, status, recommend ASSEMBLY-or-wait, and claim, renew or complete with ASSEMBLY VERSION. Keep controller operations out of role instructions. The coordinator uses role control and `advance PHASE SECOND` for bound 10, outage 39, recovery 40, loss 63 and late 181. Capture `control log` before cleaning the temporary directory. Review the outcome against the predeclared rules, not the previous winner. A new run may produce a different order.

## What the guarantee covers

See [assignment terms](../../docs/assignment.md). The fixture supplies the binding, an advancing clock and a single writer transaction per action. The exercise makes no claim about Frontier integration, the trustworthiness of a future registry, production availability, identity authentication or exactly-once delivery of external effects.
