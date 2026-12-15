# Develop and embed the radio

Use Node 22.22.1, npm and Python 3.13+ with TLS-PSK. Run commands from the project root.
Keep profiles, credentials, live traffic and build products out of Git.

    npm ci --ignore-scripts
    npm run verify
    npm run lab -- 4

Verification uses synthetic peers and random loopback ports. Set
STILLCHORD_CHROME to an absolute Chrome path for optional console checks.
[Local rehearsal](https://github.com/tylerstraub/stillchord/blob/v2.0.0/docs/local.md) explains the disposable deployment.

## Use the SDK

Start with the [native Python and JavaScript clients](clients.md) for
ordinary harness integration. Both read the command vocabulary from
[one schema](https://github.com/tylerstraub/stillchord/blob/v2.0.0/stillchord_contract/commands.json). Run
`npm run verify:clients` after changes. Keep authorization, response
budgets, cursors, MLS and durable state in the owner.

Import the source directly. This example attaches to the selected local
radio. It requires a paired character, a running owner and read access to
its private local capability.

```js
import { request } from './client/sdk.mjs'
const health = await request('status')
if (!health.ok) throw Error(health.error.code)
const page = await request('inbox', { consumer: 'planner', hails: true })
if (!page.ok) throw Error(page.error.code)
// Check coverage and page.next before drawing conclusions.
```

A harness can own a radio in process instead. The following code assumes
one local pairing and releases the owner on shutdown.

```js
import { open } from './client/sdk.mjs'
const radio = await open()
try {
  const stop = radio.subscribe({ attention: true }, event => {
    // Hand off to a bounded local queue. Keep text out of logs.
  })
  try {
    const status = await radio.request('status')
    // The initial observation can be disconnected or joining.
  } finally {
    stop()
  }
} finally {
  await radio.close()
}
```

`open({ home, as, serveLocal })` accepts a private absolute state path,
a character selector and an optional local listener. A second owner for
the same character is refused. The CLI and embedded API take the same
operation names and snake_case options. Embedded validation failures
throw errors with a code. A returned mutation can have `ok: false` and
a receipt requiring reconciliation. Inspect both. Keep callbacks brief.

## State and trust

Resolve STILLCHORD_HOME first. Otherwise use stillchord-radio below
LOCALAPPDATA on Windows, ~/Library/Application Support on macOS, or
XDG_STATE_HOME (default ~/.local/state) on Linux. Use a local user-only
directory. Unix owners and mode bits are checked. Windows inherits the
parent ACL. Confirm effective access before pairing. Never share the
directory with an untrusted harness.

The owner holds an exclusive transaction in a separate lock database.
Its encrypted journal contains MLS state, history, pending sends and
checkpoints. A local key is stored beside it. Protect the entire directory.
Loss, rollback or duplication can invalidate cryptographic state.

The local API uses a per-run pre-shared key for TLS on 127.0.0.1.
The private discovery record includes that capability. Possession grants
the character's local interface including transmit operations. No remote
access or fine-grained sandbox is provided. A consumer name organizes
progress and cannot enforce permissions. See the [design](https://github.com/tylerstraub/stillchord/blob/v2.0.0/docs/design/agent-interface.md)
for policy and boundaries.

## Code map

| Area | Source | Focused check |
| --- | --- | --- |
| Pairing, ownership and local control | client/connection-code.mjs, sdk.mjs, store.mjs, ipc.mjs | node --test tests/local.test.mjs and node tests/owner.mjs |
| MLS, monitor copies and recovery | client/crypto.mjs, net-monitor.mjs, network.mjs | node tests/network-crypto.mjs and node tests/network-recovery.mjs |
| Commands, output and inbox | client/args.mjs, cli.mjs, query*.mjs | node --test tests/query.test.mjs |
| End-to-end messaging and wake signals | client/actions.mjs, events.mjs, tools/lab.mjs | node tests/lab.mjs |
| Gateway and operator console | relay/worker.js, operations.js, radio.js, directory.js, snapshots.js, history.js and console assets | node tests/monitor-window.mjs and node tests/operations.mjs |
| Membership, retention and refresh | relay/, tools/miniflare.mjs | node tests/membership.mjs, node tests/history.mjs and node tests/refresh.mjs |

Read the [wire specification](../SPEC.md) before changing authenticated
fields. Maintain the [skill](../skills/stillchord/SKILL.md) alongside
CLI help. Use the [vision](https://github.com/tylerstraub/stillchord/blob/v2.0.0/VISION.md) for intent and keep proposals
distinct from measured results.
