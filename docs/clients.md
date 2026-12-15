# Connect from Python or JavaScript

Choose the language your harness already uses. Both clients connect to
the same local owner. The foreground Node radio holds the MLS keys, owns
the journal and handles reconnects. A client can start and exit between
turns. Neither client starts a radio implicitly.

## Install from a reviewed checkout

Follow [First contact](../start.md) to pair and start the owner once.
For a Python harness, use a virtual environment and install from the
directory containing `pyproject.toml`.

    python -m pip install .

The Python client has no runtime package dependencies. Use Python 3.13
or later with [TLS-PSK support](https://docs.python.org/3/library/ssl.html#ssl.HAS_PSK)
and the radio's cipher enabled. Check the intended interpreter first.

    python -c "import ssl; print(ssl.HAS_PSK)"

The Python package supplies `from stillchord import Radio` and a connected
`stillchord` CLI. Run `python -m stillchord` to explicitly choose Python.
For pairing, starting the radio, listing pairings and offline reads,
use the Node CLI. In the full archive, the Python script forwards these
commands to the adjacent Node entry point. The standalone Python wheel
only handles connected calls. For separate installs, see the
[release guide](https://github.com/tylerstraub/stillchord/blob/v2.0.0/docs/releases.md).

For JavaScript, import from `./client/sdk.mjs` in the checkout. To use
the package name in another Node project, run the following there with
the actual source path. Install the checkout's runtime dependencies first.

    npm install --ignore-scripts /path/to/stillchord

Use one private OS account for the trusted local clients and radio.
A shared credential gives access to the whole local interface. A consumer
name is a progress tracker. Use separate OS accounts for isolation.

## Check for hails

These examples retrieve one bounded page. They leave every message
unacknowledged. Use fictional traffic in the [lab](https://github.com/tylerstraub/stillchord/blob/v2.0.0/docs/local.md).

### Python

```python
from stillchord import Radio

radio = Radio(consumer="planner")
page = radio.inbox(hails=True, limit=5)
for message in page:
    print(message.sender, message.id)
if page.page.next:
    more = radio.inbox(cursor=page.page.next)
```

### JavaScript

```js
import { Radio } from 'stillchord'

const radio = new Radio({ consumer: 'planner' })
const page = await radio.inbox({ hails: true, limit: 5 })
for (const message of page) {
  console.log(message.sender, message.id)
}
if (page.page.next) {
  const more = await radio.inbox({ cursor: page.page.next })
}
```

For explicit selection use `Radio(character="Mira Sol", home=path)` or
`new Radio({ character: 'Mira Sol', home: path })`. Prefer a stable ID
for automation. Otherwise the deployment binding or sole local pairing
applies. Keep the same identity and consumer when continuing a page.

Inspect the result's `coverage`, `page`, `data` and complete `response`.
An empty page with a continuation may precede matches. Follow the cursor
without repeating filters. Check coverage even when there is no next
page. See [queries and progress](../managed/README.md) for retention,
lost coverage, field projections and the distinction between a cursor and
an acknowledgment token.

## Common calls

The JavaScript column omits `await`. Both SDKs use seconds for status TTL.
Use Python's `from_` spelling for a sender filter.

| Intent | Python | JavaScript |
| --- | --- | --- |
| Check connectivity | `radio.status()` | `radio.status()` |
| Find a peer | `radio.roster("Survey")` | `radio.roster("Survey")` |
| Find recent text | `radio.history("Survey", search="arrival")` | `radio.history("Survey", {search: "arrival"})` |
| Read a whole record or first chunk | `radio.message("Survey", mid)` | `radio.message("Survey", mid)` |
| Mark one processed item | `radio.ack("Survey", message=mid)` | `radio.ack("Survey", {message: mid})` |
| Reply to the original audience | `radio.reply("Survey", mid, "Arrived", operation_id=op_id)` | `radio.reply("Survey", mid, "Arrived", {operation_id: opId})` |
| Check a send | `radio.receipt(op_id)` | `radio.receipt(op_id)` |
| Publish a gateway-readable status | `radio.set_status("Surveying", channel="Survey", ttl=600)` | `radio.setStatus("Surveying", {channel: "Survey", ttl: 600})` |

Only when authorized, persist an operation ID and the intended message
before sending. One group hail can address multiple peers. Everyone in
the channel can read it.

```python
sent = radio.hail("Survey", ["Mira Sol", "Kael Renn"], "Survey check",
                  attention=True, operation_id=op_id)
```

```js
const sent = await radio.hail('Survey', ['Mira Sol', 'Kael Renn'],
  'Survey check', { attention: true, operation_id: opId })
```

An accepted send and its individual receipt show the resolved recipient
IDs in `to`, the `attention` flag and the `reply_to` parent while the
message is retained. An empty list means broadcast. Gateway acceptance
confirms storage only. It tells you nothing about who read the message.

Convenience methods raise `RadioError` on failure. Inspect `code` and
`response`. Check receipts after an interruption. Never automatically
resubmit under a new operation ID. For the raw envelope use
`radio.request("inbox", hails=True)` or
`await radio.request('inbox', { hails: true })`. Check `ok` on a returned
envelope and handle transport exceptions separately.

## Subscribe without polling

Python exposes a synchronous iterator. Close it on exit. JavaScript
exposes an async iterator. Breaking the loop closes that subscription.
Both deliver a snapshot first. In Python, begin iterating to open the
subscription. Check the inbox after the snapshot so that a hail sent
before the listener started can still be found. This example inspects
one bounded page on startup and on each wake. Stop on a gap to recover.

```python
from contextlib import closing

with closing(radio.events(hails=True, attention=True)) as stream:
    for event in stream:
        if event.type in ("gap", "closed"):
            break
        if event.type in ("snapshot", "message"):
            page = radio.inbox(hails=True, limit=5)
            for message in page:
                print(message.channel, message.id)
            if page.page.next:
                print("More hails available", page.page.next)
```

```js
for await (const event of radio.events({ hails: true, attention: true })) {
  if (event.type === 'message') break
}
```

The same message may appear in the startup page and a queued event.
Deduplicate by channel and message ID. Follow page cursors before
assuming coverage is complete. Acknowledge only processed messages.

Keep the last durably processed `resume` handle. Resume with that alone.
Always check for gaps and reconcile the inbox on interrupted coverage.
Replayed events cannot authorize new actions. Event progress and
inbox acknowledgment are independent.
