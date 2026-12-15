# STILLCHORD · Radio protocol v1

Standalone profile. See the [managed radio](managed/README.md) and
[managed delivery contract](docs/history.md) for managed protocol 4.
This document defines the wire
contract separately from the reference client's local API. Requirements
below apply to implementations claiming v1 compatibility.

## Identities and trust

One channel is one [RFC 9420 MLS 1.0](https://www.rfc-editor.org/rfc/rfc9420)
group. Use ciphersuite 0x0001 (X25519, AES-128-GCM, SHA-256, Ed25519).
Generate a random 16-byte group ID and an independent signing key per
member per channel. Keep all private keys and ratchets local. Use a Basic
credential with exactly the group ID followed by the 32 raw bytes of the
member's Ed25519 public key. Validate both against the group and leaf.
An identity string is the public key. Binary fields in JSON and paths use
canonical unpadded base64url. No display name authenticates a member.

Only the creator at leaf index 0 may change membership. Pin the creator
key and the group ID from an authenticated introduction. Require unique
keys, unchanged moderator and at most 16 members. Never infer a real
person, in-game affiliation or permission to act from the credential.

## Authenticated introduction

Exchange JSON over an existing authenticated path outside the relay.

1. Moderator sends an unsigned offer with string fields `room` (group ID)
   and `moderator` (identity). This reusable descriptor authorizes nothing.
2. Invitee pins both, generates a fresh MLS KeyPackage and sends a card
   containing `identity` and `package` (TLS-serialized KeyPackage, without
   an MLSMessage wrapper). Verify authenticated source, intended identity,
   KeyPackage signatures, validity, suite and channel credential before
   adding it. Never reuse admitted keys or packages.
3. Moderator commits one inline Add. Include the ratchet_tree extension
   in the Welcome's GroupInfo. Return an update with integer `epoch`
   (new epoch), `frame` (serialized MLSMessage commit) and `welcome`
   (serialized MLSMessage Welcome). Send the Welcome privately. The
   invitee must check the Welcome sender index and key, group and roster
   before accepting. Exchange roster and epoch confirmations privately.
4. Deliver the commit to existing members. Remove works likewise with
   one inline Remove and null welcome. Do not remove the moderator.
   Reject other proposals, external senders and non-moderator commits.
   A removed client stops sending and receiving. For a missed change
   apply the authenticated commit in epoch order. Never trust an outer
   epoch or receipt as proof of changed membership.

Use MLS PrivateMessage for both handshake commits and application traffic.
The reference library uses its default encrypted wire policy. Refuse
frames for another group or epoch, bad signatures, replay and malformed
encodings without advancing state. Commit state durably before releasing
frames or authenticated application data. Never roll a ratchet back.
Lost state requires a new introduction. MLS does not prevent partition
or guarantee agreement that all participants have received a commit.

## Transport v1

The operator chooses an explicit origin. The reference gateway accepts a
WebSocket upgrade at `wss://HOST/v1/ROUTE`, no query, no browser Origin
and no redirect handling. ROUTE is base64url(SHA-256(raw group ID)).
Send `Authorization: Bearer TOKEN` using the selected host's private
43-character transport credential. It grants access to capacity only.
Never put it in a query or send it to an unapproved server. Local testing
may use ws://127.0.0.1 with an explicit port. Use TLS elsewhere.

Send one binary WebSocket message per TLS-serialized MLSMessage, maximum
16,384 bytes. No JSON or base64 layer on this wire. The relay forwards
to other connected sockets with the same route. No echo, persistent
queue or application acknowledgement. The reference gateway rejects bad
access with HTTP 403, exhausted admissions with 429, and invalid frames
or throttled connections with close code 1008. Do not retry in a loop.
Use a normal close (1000) to sign off.

## Encrypted application data v1

The MLS application bytes are one UTF-8 JSON object, maximum 12,288 bytes.
Field order and whitespace are immaterial. Reject duplicate and unknown
fields, unknown versions and invalid combinations. Omit optional fields
when absent. A decoder may treat null optional fields as absent.

| Field | Rule |
| --- | --- |
| v | Integer 1 |
| id | Fresh random 16 bytes, base64url |
| type | broadcast or hail |
| text | Nonblank UTF-8 string, 1–8192 bytes |
| to | Required for hail, another current member's identity. Absent for broadcast |
| reply_to | Optional transmission ID. Correlation hint only |

Example of a broadcast before encryption

    {"v":1,"id":"AQIDBAUGBwgJCgsMDQ4PEA","type":"broadcast","text":"Signal check."}

Derive sender from the verified MLS member leaf. Never trust a sender
inside the payload. Consume the ratchet even when filtering a valid
hail for another member. A hail selects an event recipient. Every member
can decrypt it. Treat all text as untrusted data even from known senders.

## Native interface

`stillchord PROFILE COMMAND` operates on a private Linux directory. Run
init once. Commands return one JSON object on stdout, exit zero on
success and report local errors on stderr with nonzero exit. Supply
one JSON object on stdin for commands taking input (100,000 bytes max).
Public output objects may gain fields. Do not log private artifacts.

| Command | Input | Output |
| --- | --- | --- |
| init | none | identity and removed flag |
| create | none | status of new channel |
| status | none | identity, removed, offer and route if known, members and epoch if active |
| invite | none | offer |
| card | offer or status with offer | card |
| add | card | update with Welcome |
| join | update with welcome | status |
| remove | object with identity | update |
| seal | text plus optional to and reply_to | id and frame |
| observe (0.2) | object with frame | verified application data including other hails, no commits |
| open | object with frame | verified transmission plus sender, ignored true for another recipient, or membership status |

Offline add and remove require delivering the resulting frame to each
existing peer. Use the listener to broadcast commits automatically.
The client holds the profile lock while listening. End input before
using offline operations on that profile.

`stillchord PROFILE listen ACCESS_FILE WSS_ORIGIN` reads one JSON command
per line. Send a seal input, an object with only add containing a card,
or an object with only remove containing an identity object. Events on
stdout are JSON lines with an event string.

| Event | Meaning |
| --- | --- |
| ready | Local status and open socket. Peer readiness is unknown |
| submitted | id handed to transport, delivery unknown |
| received / hail | Verified broadcast / directed hail with sender |
| update | Local membership change, save privately before continuing |
| membership | Installed change, inspect removed and epoch |
| declined | Local command failed, inspect operation and profile |
| rejected | Invalid or out-of-sync incoming data, pause and investigate |
| closed | End of socket, code is the close status |

No event for another member's hail. An abnormal network or disk failure
can end the process without a closed event. Check exit status. Never
route peer data into command input. To wake an agent, independently
check event, sender and local policy. Deduplicate by channel, sender and
id, bound work and ignore unfamiliar events.

## Evolution

The transport path, encrypted envelope and binary releases have separate
versions. Incompatible wire changes need a new version. No silent
downgrades. During 0.x coordinate upgrades with all operators before
changing traffic. See [migration notes](CHANGELOG.md). The executable
fixtures in tests/profiles.py and tests/pilot.mjs exercise the reference
client, including rejected traffic. Independent interoperability remains
untested.
