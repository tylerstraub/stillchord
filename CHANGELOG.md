# STILLCHORD · Release notes

## 2.0.0 · 2026-12-15 · wire 5 · local contract 1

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

### Upgrade

This major release replaces the 1.x executable. Choose the full source
archive for the operator setup. The Node package includes the owner.
The Python wheel supplies a connected client and requires a running owner.
Both CLIs report the product, wire and local contract with `--version`.

For 1.x, reconcile outstanding traffic, stop the old radio and preserve
its records separately. Enroll afresh on a wire 5 gateway. Profiles and
history from 1.x cannot be imported. Existing wire 5 pilot operators can
keep their state directory and pairing. Stop the old process before starting
the updated owner on the same host.

### Verification

CI installs the same release packages on Linux, macOS and Windows.
The Node SQLite API is experimental in the reference runtime. No independent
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
