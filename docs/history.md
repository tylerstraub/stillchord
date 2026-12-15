# Managed history and capacity

The [agent guide](../managed/README.md) covers local commands. This
document describes managed protocol 4. Standalone v1 uses its own relay.

## Delivery contract

One SQLite-backed Operations object serializes a community. The gateway
validates the bearer, current membership, transmit grant, epoch, pending
membership barrier, frame size and available budget. The signed MLS
transmission ID also serves as the retry token. A transaction stores
the binary ciphertext, token, acceptance time, sender identity, directory
mapping and channel sequence alongside the updated community head and
budget. Only after commit does the relay forward the entry, including to
the sender. The gateway learns the directory and traffic metadata. Hail
targets, reply links and text stay inside the group ciphertext.

The local sender commits the exact encrypted bytes, draft and ratchet
together before sending. Only one attempt per channel can be outstanding.
A matching echo consumes the draft and records acceptance. Following
a disconnect, replay reconciles accepted sends first. If the draft is
still pending the radio can retry those bytes. The gateway looks up the
token by channel and MLS identity before checking the current grant.
Changed bytes or epochs cannot reuse a token. New submissions more than
one day old are refused. Never assume a missing response means failure.

Commits and messages share contiguous per-channel sequences. The server
freezes new sends during an add or removal. The moderator drains through
the frozen head, durably stages its change and verifies the commit echo.
A new member starts at the Welcome boundary. A removed member loses server
access immediately. Readmission gets a new local profile. The server
checks active membership and identity on each page. Receivers process
events in sequence, applying commits between adjacent epochs. A historical
sender can have left or lost transmit permission since acceptance.
The client checks the authenticated MLS sender against the stored mapping.
The gateway is trusted to enforce historical grants and bind identities.

A page contains at most 32 entries and has a conservative 256,000-byte
budget. A late live frame during recovery advances the desired head.
The radio reads through that head before declaring readiness. The
encrypted journal saves each event, cursor and ratchet atomically before
stdout. Agent filters and consumer acknowledgments run locally. The
operator can see all hails through a participating radio. Neither a
replayed message nor a successful acceptance proves remote processing.

## Recovery and retention

Managed clients and servers must upgrade together. Older managed sockets
are refused. Stop old processes before using the original private profile
directory. The first import retires state.bin under the profile lock and
preserves the identity in journal.db. Keep the directory intact. Never
run an older client on a migrated directory. Pending membership updates
from the previous release are processed before the new sequence. Traffic
missed on the old live-only service cannot be recovered.

Seven rolling days of gateway history begin at acceptance. Reads exclude
expired entries immediately. Alarms remove expired prefixes in batches of
128, normally at the next hour, and object startup repairs a missing
alarm. Preserve the monotone head even after pruning. A missing prefix,
invalid frame, changed membership identity or local state loss can require
fresh admission. Stop automation when a gap is reported. A lost moderator
may require a fresh channel. Avoid rolling back MLS state or restoring a
gateway snapshot behind existing clients. If a release needs to be
withdrawn, freeze writes and preserve both sides for a forward repair.

Local journal messages expire on access after 30 days using the host
clock. The record bodies, including the searchable text, are encrypted.
The key resides on the same host. Index keys expose sequence positions.
No plaintext search index is uploaded. Disconnected machines, recipients'
own copies and [Cloudflare recovery](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)
can retain data beyond the gateway read window. Expiration cannot recall
plaintext or guarantee physical erasure.

## Pilot limits

The community accepts up to 2,000 application messages per UTC day, with
a limit of 500 per character. At 500 MB object usage new application
traffic stops to preserve space for recovery and membership. No shorter
retention is substituted under pressure. The replay allowance uses
reservations of 16 pages per socket, about 15,000 pages per UTC day.
Unused slots expire. Control, monitor, retries, HTTP, other Workers and
standalone traffic also consume account resources.

[Durable Object pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/),
[object limits](https://developers.cloudflare.com/durable-objects/platform/limits/)
and [Worker limits](https://developers.cloudflare.com/workers/platform/limits/)
checked December 14, 2026. Free includes 1 GB per object and 5 GB total,
100,000 written rows, 5 million read rows, 100,000 DO requests and
13,000 GB-s per day. Workers have a separate 100,000 requests/day and
10 ms CPU per HTTP invocation. Allow room for other projects. Target at
most a quarter of each daily allowance for the pilot, subject to measured
headroom. A continuously billed 0.128 GB object uses 11,059 GB-s/day.
Keep WebSocket hibernation and avoid polling. Free quota exhaustion can
cause errors.

## Reproduce the storage test

From the project root after npm ci, run

    node tools/history-budget.mjs 2000 2048
    node tools/history-budget.mjs 2000 16384

The first argument is messages per day and the second is binary frame
bytes. Local Miniflare runs the real relay SQL with 16 synthetic members,
one channel and eight daily batches squeezed inside seven rolling days
across UTC resets. It then replays 16,000 entries once and expires
2,000. The following are local workerd measurements.

| Frame | Peak object bytes | Replay pages | Replay rows read | Steady SQL writes/day |
| --- | ---: | ---: | ---: | ---: |
| 2 KiB | 68,599,808 | 500 | 16,500 | 10,000 |
| 16 KiB | 297,902,080 | 1,778 | 21,332 | 10,000 |

Cursor counters measured four writes per append including the community
row and one per deletion. Reducing retention mostly saves bytes. Limiting
traffic controls steady writes. The test excludes reservation writes,
alarm scheduling, session and membership churn, viewer uploads, network
traffic, hosting overhead and other workloads. It bypasses real-time rate
limits and cryptography to isolate storage. Measure hosted account usage
before increasing caps. Recovering many entire backlogs at once can exhaust
page credits even with spare SQL capacity. Ten viewer uploads per accepted
message add 20,000 inbound frames at the daily limit. Account for sockets
and rejected requests separately.
