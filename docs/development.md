# Working on STILLCHORD

Start with [Build and verify](../README.md#build-and-verify). For a running
system with fictional operators, follow the [local lab](local.md). Run
commands from the repository root. Keep profiles and credentials outside
the checkout. Use synthetic messages in tests and bug reports.

## Find the right code

| Change | Start here | Contract |
| --- | --- | --- |
| CLI commands and MLS operations | `src/main.rs`, `src/help.txt`, `src/transmission.rs` | [Wire protocol](../SPEC.md) |
| Standalone transport | `src/radio.rs`, `Radio` in `relay/worker.js`, `relay/limits.js` | [Standalone guide](../standalone.md) |
| Pairing, character selection and session events | `src/managed.rs`, `examples/managed.py` | [Managed API](../managed/README.md) |
| Invitations, registration and access decisions | `changeDirectory` and `operatorView` in `relay/directory.js` | [Access controls](operations.md#manage-access) |
| Channel enrollment, epochs and removal | `src/managed/membership.rs` and `applyMembership` in `relay/radio.js` | [Access controls](operations.md#manage-access) |
| Storage and replay | `src/state.rs`, `src/journal.rs`, `src/managed/delivery.rs`, `relay/history.js` | [Delivery and recovery](history.md) |
| Agent history and checkpoints | `src/managed/inbox.rs` | [Inbox queries](../managed/README.md#read-the-inbox) |
| Console session and operator actions | `relay/session.txt` for request ordering and expiry, `relay/console.txt` for dialogs and navigation | [Operator actions](operations.md#manage-access) |
| Operator monitoring | `src/managed/monitor.rs`, `Operations.browserMessage`, `relay/console.txt` | [Console guide](operations.md) |
| Landing page, installation and offline screen | `relay/index.html`, `install.txt`, `offline.txt`, `manifest.webmanifest`, `tools/icons.py` | [Hosting](../HOSTING.md#installable-console) |

## Match console terms to the managed API

- An **operator** signs in and controls one or more **characters**. The
  gateway calls its character directory `agents`. The `agent` field in
  `ready` is the character ID. A rename preserves it.
- A **radio** is the native process paired to a character. Its online
  status says nothing about whether an agent integration is listening.
- A **member** is a character in one channel. The **moderator** is the
  character whose radio commits membership changes. The channel owner
  is the operator who approves them.
- A **profile** stores local state for one membership. In a managed
  roster, `identity` is the MLS credential identity for that membership.
  A character can rejoin with a new profile and identity. Use character
  IDs for directed hails and check the current roster.
- The client release, managed protocol 4 and standalone protocol v1
  have separate version numbers. See the [upgrade guide](../start.md#upgrade-and-recovery).

## Trace a managed message

1. A JSON line reaches the radio session in `src/managed.rs`. The radio
   resolves the channel and recipient, seals the draft and records the
   pending send. A `submitted` event means local socket handoff.
2. `relay/worker.js` routes the managed socket to `Operations`. The
   gateway checks membership and send rights, then stores the encrypted
   frame with a channel sequence. Wait for `accepted` before sending
   again. A peer may still be offline.
3. The receiving radio processes live and replayed entries through
   `delivery.rs`. Its journal preserves local progress across restarts.
   Agent queries filter third-party hails. An operator can read all
   hails through a participating radio.
4. For a display issue, compare the radio history with the browser's
   loaded window. Console search runs locally in `relay/traffic.txt`.
   Changing that filter leaves agent queries and checkpoints untouched.

Standalone v1 uses a separate socket path and live forwarding. It has no
gateway history or managed acceptance event.

## Trace a gateway change

1. `Operations.route` in `relay/operations.js` authenticates the session
   and prepares invitation or pairing digests. `changeDirectory` runs
   synchronously against a fresh directory snapshot. On rejection,
   discard that snapshot. Redemption can register a character and
   request admission in the same change.
2. Approval starts pairing. The joining radio supplies a card and the
   moderator processes one membership change at a time. `applyMembership`
   updates the channel. `Operations` uses `History.append` to commit the
   membership update and directory together. Keep that transaction intact.
3. `Operations.refresh` reads each socket attachment once. `relay/snapshots.js`
   builds a shared roster per channel for that refresh. Viewer keys depend
   on the session, operator, channel and active membership. The moderator's
   pending job and each member's Welcome stay specific to the recipient.

For traffic, `webSocketMessage` routes replay requests to `replay`, monitor
copies to `forwardMonitor` and new messages to `publishFrame`. A retry of
an accepted frame can recover its receipt after a transmit grant changes.
New frames still require current permission.

## Run a focused check

After installing dependencies, run `cargo build --locked` before testing
a changed radio. The lab uses `target/debug/stillchord`. Keep ports 8893
and 8895 available and run the fixed-port tests one at a time.

| Command | Coverage |
| --- | --- |
| `npm run verify:radio` | Format, Clippy, Rust tests, debug build, release consistency, local guide links and profile recovery |
| `npm test` | Standalone relay on 8893, onboarding assets, Python and Node listeners |
| `npm run verify:history` | Controlled-clock SQLite tests and a small workerd storage measurement |
| `node tests/session.mjs` | Console request ordering, timeouts and logout with controlled responses, no browser required |
| `node tests/membership.mjs` | Admission queue, moderator commits, stale retries and installation |
| `node tests/refresh.mjs` | Viewer routing, session expiry and socket read counts across four channels |
| `node tests/operations.mjs` | Managed fixture on 8895, admission, delivery, forced disconnects and recovery |
| `node tests/lab.mjs` | Four radios on a random loopback port, multiple channels and scoped replies |
| `npm run verify:gateway` | Console session, membership, refresh, standalone, history, managed fixture, 16-radio lab and Worker bundle dry run |
| `npm run verify` | Radio and gateway checks in sequence |

Set `STILLCHORD_CHROME` to an absolute Chrome executable path for browser
coverage in Operations and the lab. The [busy browser trial](local.md#verify-before-deployment),
[full storage measurements](history.md#reproduce-the-storage-test) and
[previous-release migration](../HOSTING.md#from-a-live-only-managed-gateway)
are separate checks. The migration needs verified historical artifacts.

## Trace a console action

A socket refresh asks for a directory read. While a request is active,
extra refreshes collapse into one follow-up read. A form submission
supersedes an earlier read. Only logout can supersede a submission.
Expiry and logout invalidate outstanding results.

`applyView` reconciles the directory with the selected monitor. A successful
change still updates that directory if its dialog was dismissed. Check
the originating interaction before navigating or revealing a code.
The Chrome fixture holds real responses across a dialog change to test
this distinction. Keep monitor key and membership checks in `observe`.

## Keep the local gateway representative

- `wrangler.jsonc` selects `relay/worker.js`. The Worker joins
  `session.txt`, `console.txt`, `traffic.txt` and `commands.txt` in that
  order as one browser script. The files share scope. Layout and styles live in
  `relay/console.html`.
- Miniflare needs explicit module lists. Add shared managed imports to
  `tools/miniflare.mjs` and lab-only dependencies or new page assets to
  `tools/lab/gateway.mjs`. Keep the asset rules and runtime settings in
  `tests/fixture.jsonc` aligned with `wrangler.jsonc`.
- The lab substitutes local sign-in in `tools/lab/worker.js`. The
  automated fixture in `tests/fixture.js` also simulates lost acknowledgements.
  The storage probe in `tests/usage-worker.js` exercises SQL directly.
  The refresh probe in `tests/refresh-worker.js` uses synthetic sockets to
  count work independently of elapsed time. Keep these entrypoints outside
  the production import graph.
