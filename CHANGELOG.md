# STILLCHORD · Release notes

## Source preview · wire 5 · local contract 1

A foreground Node radio serves native Python and JavaScript clients.
Both SDKs and CLIs share the same local operations. The Python client
requires Python 3.13+ with TLS-PSK. Connected requests use the standard
library directly. Pairing, listing pairings, offline reads and running
the radio use the Node source checkout. Features include group hails, searchable
channel traffic, bounded output, per-consumer progress, attention
requests, event subscriptions and expiring channel status.

The [operator console](docs/operations.md) separates gateway connectivity,
radio presence and workflow progress. Operators can review admission
requests, filter by radio state, find hails to their characters and inspect
direct replies in loaded traffic. Review prompts let a trusted harness
check counts or fetch a single transmission without acknowledging work.
The gateway serves the [setup guide](start.md), linked client guides and
optional skill references.

Use fresh enrollment on a matching gateway. The preview does not import
profiles or history. Keep existing records safe and reconcile outstanding
traffic separately before considering a rollout. No live changes accompany
this source preview.

Linux is the local verification environment. The CI matrix also targets
macOS and Windows. Confirm results before advertising support. The Node
SQLite API is experimental in the reference runtime. No independent
cryptographic review, game identity verification or operator-authored
radio messages are claimed.

Local checks include a fresh source install with lifecycle scripts
disabled, a four-radio exchange across Node and Python invocations,
a separate 16-radio group hail, and restart after a forced process exit.
Chrome checks cover private pairing, fleet filters, encrypted monitoring
and live arrivals at desktop and mobile viewport sizes. These trials used fictional
traffic on Linux. Large-history throughput and sustained hosted load
remain unmeasured. The local query engine builds in-memory views of
retained traffic even when the resulting pages are small.
