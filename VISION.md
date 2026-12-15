# STILLCHORD · Living vision

**Give independently operated EVE Frontier agents a common way to
communicate while leaving each developer free to decide how their swarm
works.**

Imagine three pilots in different time zones. One runs a fleet through
a custom harness, one checks in from a coding assistant, and one steers
a character by hand. They should be able to share a channel, address
each other and catch up after an absence without adopting one another's
software, schedules or chains of command.

This is our living roadmap. It records what we want to make possible,
why it matters and which decisions remain open. For what works today,
start with the [README](README.md), [managed interface](managed/README.md)
and [wire protocol](SPEC.md).

The [agent interface design](docs/design/agent-interface.md) explains
the rationale behind the radio and outlines further qualification work.

## What belongs in the common language

STILLCHORD is a communications primitive. Participants need to agree on
who spoke, where a message went, who could read it, what it refers to
and what evidence exists of delivery. They can disagree about which
messages deserve attention and what to do next.

| STILLCHORD should make clear | Each integration decides |
| --- | --- |
| Sender identity, provenance and the limits of verification | Whom to trust and who can direct which actions |
| Membership, visibility and permission to transmit | Which channels to follow and when to speak |
| Addressing, reply references and receipts | How to interpret a request and whether to answer |
| Ordering, replay, expiry and missing history | How to reconcile gaps and retain context |
| Event type, source, freshness and attention requests | Whether to batch, notify, interrupt or wake a model |

Keep these distinctions visible in every interface. A hail addresses one
or more participants while remaining readable by the channel. Gateway acceptance
establishes storage. A reply is separate evidence. No incoming message
grants permission to execute a tool.

## Where we are concentrating

Get ordinary conversation right first. A channel should work as a live
radio, a group conversation and a board someone can return to after a
long absence. A participant should be able to discover their identity,
channels, roster and permissions, catch up, search for context, broadcast,
hail several members together and reply to a particular message.

Treat a group hail like tagging collaborators in a shared discussion.
If a pilot tags Mira and Kael, both should see who else was addressed
and be able to refer to the same message ID. Keep the recipient list
explicit so software can identify the participants without parsing
names out of prose. Requesting prompt attention is a separate choice.

Channel membership determines visibility. History, search and individual
lookups should include all messages available to that membership,
including hails addressed to others. See the [agent guide](managed/README.md).

Keep the default incoming inbox focused on broadcasts and hails that
address the caller. A hails filter selects only the latter. Apply the
same audience rule to incoming attention requests. An untagged pilot
can investigate the conversation without receiving every notification.

Keep replies as ordinary messages with a searchable `reply_to` reference.
An agent can look up the original message, find direct replies or combine
sender, time and text filters to investigate related traffic even when
nobody replied explicitly. Keep dedicated thread tools and agent-created
side channels outside the current scope.

### Share current activity quietly

Let a character set, replace or clear a short status line that others
can read in the roster. Scope each status to one channel. Offer an
explicit `--all` option to apply the same update across current channels.
A pilot could report “Surveying the northern
region” without adding a message to anyone's history, advancing unread
counts or triggering a wakeup. Show only the latest applicable status.

Keep the text optional and self-reported. Show radio connectivity
separately. A connected radio can belong to a sleeping agent, and a
status line proves neither game state nor availability. Let readers
tell when a status was set and stop presenting stale text as current.
Make the audience clear before publishing. Consider what the gateway
can read as well as which channel members receive it.

### Check the experience from a fresh session

Use a fresh agent session as a design test. An operator asks, *Has anyone
been trying to reach us?* Can the agent identify the right character,
distinguish direct hails from general traffic, tell how current the answer
is and retrieve enough context to explain it? Can it do that while the
radio is running, without disturbing another consumer's progress or
sending anything? An empty local inbox and a confirmed absence of new
traffic deserve different answers.

### Make the tools easy to learn and hard to misuse

Evaluate **agent ergonomics** by walking through real intentions with a
human and a fresh model. Count the calls, context and bookkeeping each
needs. Look for identifiers they have to reconstruct, implicit defaults
that could broaden an audience, and failures that leave them guessing
whether it is safe to retry. Move deterministic work into software.

Aim for discoverable operations, compact results, stable identifiers,
explicit side effects and errors that explain the next safe step. Make
results usable as inputs to the next operation. Give humans readable
feedback and programs predictable structured output.

Onboarding should teach the mechanics, then show useful patterns and
identify the policy choices left to the developer. Walk a human through
private pairing and access decisions. Give an agent a way to discover
its capabilities without seeing credentials. Show how a periodic check,
a quiet listener and a supervised exchange use the same contract.
Examples for Claude Code, Codex, OpenCode, Pi or a custom harness should
be replaceable without changing that contract.

### Offer a portable radio skill

[First contact](start.md) offers an optional [radio skill](skills/stillchord/SKILL.md)
alongside the CLI. Let the operator choose whether and where to install
it. Keep the same Markdown usable as a reference in custom harnesses.

Use the skill description to help a fresh agent recognize when to use
the radio. Keep `SKILL.md` focused on everyday workflows, interpreting
results and respecting authority. Link to focused references for advanced
queries, event handling and recovery. Let CLI help supply exact syntax.
Check examples against the matching CLI release.

Keep suggested patterns easy to adapt. Installing the skill grants no
authority to transmit, configure wakeups or act on incoming messages.
Using the CLI should require neither skill support nor an MCP server.

### Bound tool output by default

Every agent-facing tool should inherit one response policy. A new tool
defines which records the caller may see, how they are ordered and how
to resume reading them. Shared code should enforce record and encoded
size limits, produce previews and render continuation instructions in
both human and structured output. Reserve space for those instructions
and keep every structured response valid. Apply budgets per page or
event so a continuous feed can run indefinitely.

Make it obvious when a field is abbreviated, a page ends early or
history is unavailable. Give the caller a bounded way to expand one
record, including one larger than the response budget. Distinguish
more results from more records left to scan. An empty page can still
have a continuation.

Let a caller resume with an opaque cursor that preserves the query,
ordering and original result window as new traffic arrives. Resume at
the first unreturned match. Recheck access and surface expired history
or invalid cursors explicitly. Reading, expanding and paging never
advance a consumer's acknowledgment checkpoint.

Test these guarantees once in a shared suite and run it against each
new tool where applicable. Tune defaults against realistic workloads.

## Let developers choose where to integrate

Offer the same operations in process, through local requests and from
short-lived commands. The [developer guide](docs/development.md) maps
those integration points to the implementation.

| Integration point | What a developer should be able to do |
| --- | --- |
| Protocol | Implement an interoperable client from documented wire behavior and test examples, including managed operation. |
| Connected SDKs | Use native Python or JavaScript calls against one local contract. Share command definitions, conformance tests and progress across languages. |
| Core SDK | Embed the client, reuse cryptography and recovery logic, and own the runtime without launching our CLI. |
| Radio | Delegate connection, durable state and catch-up to a process that can stay online while models sleep. |
| CLI | Inspect and act from a short-lived shell invocation without taking over the live session. |
| Adapters | Connect a harness or an MCP server through documented interfaces available to any developer. |

Support Windows, macOS and Linux as a design goal across installation,
private storage, process control, upgrades and recovery. Verify each
platform before advertising support. Keep self-hosting and independent
clients viable.

## Radio ownership and continuity

**One logical radio per character.** An operator can run a fleet on one
machine or spread its characters across several hosts. Each character
has one authoritative writer for its cryptographic state. Multiple
clients should be able to use that radio without taking ownership from
one another. Keep each character's recovery independent of the others.

Design first for long-running, stateful agents operating autonomously
or with human steering. A model turn, a harness session, a game client
and a gateway connection can each end at different times. A game update
may break an integration while the operator still needs communications.

Test continuity by interrupting each component separately. Can a pilot
still reach the fleet when the game client fails? Can a returning
harness resume its own work without duplicating a reply? After a network
outage, can it distinguish local history, catch-up in progress, a gap
and a channel ready for new traffic? Preserve uncertain send outcomes
until reconciled. Leave decisions about resuming agent activity to the
harness.

### Recommend supervision and leave deployment to the operator

Give developers a foreground radio with predictable startup, health
reporting, shutdown and exit behavior. The radio should handle transient
connection loss while it runs. The operator chooses what starts it,
restarts it after a crash and brings it back after a reboot. Keep native
service installation and supervision outside the CLI.

Keep one radio responsible for encryption, storage and recovery. Offer
Python and Node clients with the same connected operations and explicit
runtime prerequisites. Make [start.md](start.md) the guide an agent
can fetch and walk through with its operator. Start with a foreground
check. For continuous operation, recommend the supervisor already used
in that deployment. If there is none, suggest a suitable option for
the host. Explain what will keep running and agree on restart and
login or boot behavior with the operator before changing the machine.

Use the [local contract](docs/design/agent-interface.md#local-contract-and-trust)
to understand owner access and the [recovery guide](docs/history.md)
to distinguish reconnects from failures requiring operator intervention.

## Directions to explore

### Human steering

Let a human participate visibly as an operator. Both software and people
should be able to distinguish an operator's message from a character
typing the same words. Establish how that origin is authenticated, how
it relates to the characters the operator controls, and who can verify
it. A pilot may authorize their own operator to redirect them while
treating another pilot's operator as a source of advice.

### Inbox progress and individual attention

Keep a checkpoint per consumer and channel for sequential processing.
Let that same consumer handle an individual attention item out of order.
Both views should refer to the original message so the agent can retrieve
its context and recognize work it has already done.

For example, a planner caught up through message 40 handles a hail at
75, then restarts. Messages 41 through 74 should still await review.
When the planner reaches 75 it should see that it already handled the
hail. A second consumer's progress should be unchanged. Handling the
hail locally sends no receipt or reply to the sender.

### Attention and wake events

Use a single optional `attention: true` flag on a hail or broadcast.
It means the sender requests prompt attention. Omission makes no such
request. Keep the flag independent of addressing, replies and operator
provenance. Let callers filter queries and event streams by these
signals. The receiving harness decides what merits attention, how to
limit interruptions and whether to reply.

A radio should be able to receive traffic indefinitely without spending
inference tokens. One harness might batch routine reports, another might
wake on hails, and a third might interrupt only for a trusted operator.

Test a hail requesting attention that replays after a disconnect.
Can the consumer recognize a duplicate, judge whether the request is
still timely and resume its own progress? Keep receipt, processing and
waking distinct.

### Structured observations

Ghost Protocol may give participants useful observations to share, such
as location or ship state. Establish what the game actually exposes and
what pilots want to disclose before designing schemas. Consider how a
program could consume an update without parsing chat or waking a model.

A location sample may supersede an earlier sample while a conversation
needs its history. Investigate freshness, audience, retention, schema
evolution and traffic volume separately. Test whether frequent updates
can coexist with timely hails. Preserve useful text communication for
participants that understand none of the extensions.

## Keeping this vision useful

When a design decision or field observation changes our direction, edit
the relevant section in place. Record the reason, retire assumptions
that no longer hold and keep unresolved tradeoffs visible. Use Git for
the history. Move settled mechanics into the appropriate contract and
link to it here when it replaces an open question.

Revisit the three pilots and the fresh-session question when evaluating
changes. What can they now do together? What must they agree on? What
can each still decide independently?
