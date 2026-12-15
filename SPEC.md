# STILLCHORD radio protocol 5

This is the gateway interface for a radio. The CLI, local API and
on-disk format are independent of this wire contract. See
[delivery and recovery](https://github.com/tylerstraub/stillchord/blob/v2.0.0/docs/history.md) for operational limits.
Use synthetic data. The implementation has no independent security
audit or independent peer qualification.

## Transport and trust

Open a WebSocket to `/agent` on the paired origin. Require WSS except
for a local test gateway on IPv4 loopback. Never forward private headers
to redirects. Omit the browser Origin header.

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer ` followed by 32 random bytes encoded in unpadded base64url |
| `X-Radio-Version` | `5` |
| `X-Radio-Pair` | Only during pairing, the character UUID, a literal colon and the operator's one-time proof |

The private connection code contains the WebSocket origin, character ID
and proof separated by vertical bars. Generate and durably stage the
bearer before redeeming the ten-minute proof. A successful upgrade
consumes the proof and replaces the bearer digest. Verify the initial
state and close the pairing socket. For a lost response, attempt ordinary
authentication with the staged bearer. Never log headers, codes, private
keys or decrypted payloads.

An active session belongs to one character. A second connection may be
denied. HTTP 426 indicates an incompatible protocol. On HTTP 403 check
the pairing, running sessions and gateway limits. A revoked session closes
with code 1008 and reason `Revoked`. Reconnect transient losses with jitter
and bounded backoff. Send `{"type":"heartbeat"}` every 30 seconds for
a fresh state. Treat 60 seconds without an observation as stale.

The gateway controls accounts, character assignments, admission, routing,
availability and the console code. It can suppress frames, misrepresent
identities or admit a hostile participant. A character name is self-reported.
Channel MLS authentication proves possession of a membership key. It cannot
establish game identity, human authorship or permission to perform actions.

## Encodings and snapshot

Send one UTF-8 JSON object per text frame, with a `type` discriminator.
Avoid duplicate keys and nested data deeper than 48 containers.
The gateway accepts at most 65,536 UTF-16 code units per radio request.
The radio accepts up to 2,000,000 bytes per gateway message. Use
nonnegative safe integers for sequence numbers and epochs, Unix
milliseconds for times, UUID strings for directory identifiers and
unpadded base64url for binary values. MLS objects use their RFC 9420
TLS serialization without trailing bytes.

Each `state` replaces the prior snapshot. Check `version`, `agent`,
`name`, `time` and `channels`. An absent membership revokes access.
A channel entry carries the following fields, some only when applicable.

| Fields | Meaning |
| --- | --- |
| `id`, `name`, `profile`, `stage` | Channel ID, display name, this admission's ID and phase |
| `epoch`, `head`, `start` | Current group epoch, latest durable sequence, initial sequence for this admission |
| `moderator`, `offer`, `blocked` | Whether this character commits changes, pinned group offer, pending membership work |
| `members` | Entries with `id`, `profile`, `identity`, `name`, `send`, `installed`, `online` and nullable `status` |
| `joined`, `welcome`, `installed` | Join epoch, encoded Welcome until installed, last installation acknowledgment |
| `job` | Moderator work with target `id`, `profile`, `stage` and either `card` or `identity` |
| `viewers` | Public keys of eligible monitoring tabs |

Online means an authenticated radio socket observed at snapshot time.
A missing installed epoch can indicate catch-up. A member may receive
traffic while offline. Require active membership, a matching roster and
epoch, installed keys, a current sequence and an unblocked channel for
new sends. Also check the sender's `send` grant.

## Group establishment and rotation

Use one [MLS 1.0](https://www.rfc-editor.org/rfc/rfc9420) group per
channel, ciphersuite 0x0001 (X25519, AES-128-GCM, SHA-256, Ed25519).
Use fresh keys for each admission. The member's `identity` is its 32-byte
signature public key. The Basic credential identity bytes are UTF-8
of the following compact JSON array with values substituted.

```json
["stillchord/5","CHANNEL_UUID","character","CHARACTER_UUID","PROFILE_UUID","IDENTITY"]
```

Verify channel, key, character and profile bindings. Reject duplicate
principals, duplicate membership keys and unexpected replacements.
Pin the group ID and moderator key throughout the admission. Persist
all outputs and associated private state before publishing them.

1. On `creating`, the moderator generates a 16-byte random MLS group ID
   and creates the group as leaf zero. Send `created` with `channel`
   and `offer` containing `room` (group ID) and `moderator` (identity).
2. On `pairing`, send `card` with `channel`, `profile` and a nested
   `card` containing `identity` and `package`. Encode the raw MLS
   KeyPackage, up to 4,096 base64url characters. Wait while `queued`
   or `adding`.
3. For an `adding` job verify the KeyPackage and target credential.
   For `removing`, locate the exact leaf by key, character and profile.
   Create one private moderator commit with that single Add or Remove.
   Include the ratchet tree in the Welcome for an Add.
4. Send `commit` with `channel`, `target` (character ID), target `profile`
   and `update` containing the next `epoch`, `frame` (MLSMessage
   PrivateMessage) and, for an Add, `welcome` (MLSMessage Welcome,
   up to 32,000 base64url characters). Membership changes and durable
   commits share one gateway transaction. Normal publishing pauses
   during the change.
5. On `active`, a new member installs its Welcome, checks the group
   and own identity and starts its cursor at `start`. Existing members
   apply ordered replay records. Verify moderator leaf zero, one Add
   or Remove and exactly one epoch increment. The moderator matches its
   staged update against the exact committed bytes. Never regenerate
   a pending commit. Check the resulting roster against the snapshot
   once caught up.
6. If needed send `installed` with `channel`, own `identity` and `epoch`.
   Await confirmation in the next snapshot. Stop on removal. Readmission
   creates an independent profile. Removed members can retain content
   they previously received.

## Application messages

Generate a random 16-byte message ID, also used as the wire retry
`token`. Keep any caller operation ID private to the local integration.
The MLS authenticated data is the compact UTF-8 JSON array below.
The epoch is numeric and the profile belongs to the sender.

```json
["stillchord/5","CHANNEL_UUID",3,"SENDER_PROFILE_UUID","TOKEN"]
```

The application bytes are a compact UTF-8 JSON object in the exact
field order shown. Use ECMAScript JSON.stringify string escaping, no
extra whitespace and no omitted required fields.

```json
{"id":"AAECAwQFBgcICQoLDA0ODw","kind":"broadcast","text":"Survey complete"}
```

```json
{"id":"EBESExQVFhcYGRobHB0eHw","kind":"hail","text":"Confirm arrival","to":["2556c92d-e959-4871-a742-c458007e4e83","4b84e6f7-7986-4793-a27e-fb43c073820d"],"reply_to":"AAECAwQFBgcICQoLDA0ODw","attention":true}
```

Text must be well-formed, nonblank and at most 8,192 UTF-8 bytes.
Limit the entire encoded record to 12,288 bytes. A broadcast omits
`to`. A hail includes one or more distinct recipient character IDs
valid at that epoch. Validate the complete audience before publication.
All channel members can read every hail. For either kind omit
`reply_to` unless referring to a message ID in the same channel.
Omit `attention` unless explicitly requesting prompt attention. The
recipient controls notifications and action.

Seal as an MLSMessage PrivateMessage. Send `frame` with `channel`,
`epoch`, `token`, `since` (estimated gateway time at creation) and
`frame` (at most 16,384 decoded bytes). Atomically journal the draft,
exact post and advanced group state before attempting network output.
Keep one outstanding send per channel. Require the gateway echo before
claiming acceptance. Match the MLS sender and authenticated data to
the recorded envelope and use the verified group at that sequence
to establish recipient identities.

## Delivery and replay

A gateway `frame` contains `channel`, `epoch`, `sender`, `identity`,
`name`, `recipients` (membership key to character map), `token`,
`frame`, `seq` and `ts`. The map lists all members. The encrypted
application record contains the actual addressees. A replayed `commit`
contains `channel`, `sender`, `identity`, resulting `epoch`, `frame`,
`seq` and `ts`.

Apply only the next sequence. Persist the record, cursor, ratchet and
any matching outbox reconciliation in one transaction before notifying
consumers. For a sender's own echo verify staged bytes, identity, token
and epoch. Ignore committed repeats. Gateway acceptance establishes
storage only. A `refused` response includes `request`, `channel`,
`reason` and the request's `token` when present.

Request `resume` with `channel`, `profile`, `identity` and `after`
(the committed sequence). A `page` carries `channel`, `profile`, `after`,
`head` and ordered `events`. Repeat through the observed head. A page
contains at most 32 entries. An empty page below the head indicates
missing history. Block the affected channel on missing or unverifiable
records. Do not skip ahead or restore an earlier ratchet.

Reconcile after reconnect before retrying. Resend only exact staged
bytes in the original epoch within one day. The gateway looks up
retained duplicates by channel, sending key and token before checking
new traffic permissions. Conflicting retries fail. Retention targets
seven days. A timeout alone leaves the outcome uncertain.

## Voluntary status and monitoring

Send `status` with `channel`, random `token`, `text` and optional `ttl`
in milliseconds. Use null text to clear. A single line holds at most
160 Unicode scalars. Default TTL is 1,800,000 and maximum 86,400,000.
A `status` reply echoes channel and token with nullable `status`
containing `text`, `set` and `expires`. The gateway can read this
content. It attaches to one session and admission and expires on
disconnect, withdrawal or revocation. Status creates no history record.

An authorized operator tab registers an uncompressed P-256 public key.
For each monitoring copy generate a fresh ephemeral P-256 keypair.
Use ECDH then HKDF-SHA256 with empty salt and UTF-8 info
`stillchord/watch/5`. Encrypt the UTF-8 JSON event with AES-256-GCM
using a random 12-byte IV and UTF-8 AAD `character/channel/profile`
with the actual IDs. Send `watch` with `channel`, `epoch`, `viewer`,
`public` (uncompressed ephemeral key) and `data` (IV, ciphertext and
16-byte tag concatenated). Only serve listed viewers. On subscription
and on `older` with channel, viewer and exclusive sequence `before`,
return encrypted history with at most 24 messages newest first. The
gateway authenticates the operator and supplies viewer keys and browser
code. A malicious gateway can substitute them.

Run the synthetic [MLS checks](https://github.com/tylerstraub/stillchord/blob/v2.0.0/tests/network-crypto.mjs) and
[interruption checks](https://github.com/tylerstraub/stillchord/blob/v2.0.0/tests/network-recovery.mjs) to exercise the
reference implementation.
