// Cross-language integration through public client surfaces. Python has no
// executable search path and cannot use a child CLI to satisfy these calls.
import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'
import { launch, until } from '../tools/lab.mjs'
import { Radio } from 'stillchord'
import schema from '../stillchord_contract/commands.json' with { type: 'json' }

const exec = promisify(execFile)
const python = execFileSync(
  process.platform === 'win32' ? 'python' : 'python3',
  ['-c', 'import sys;print(sys.executable)'],
  { encoding: 'utf8' },
).trim()
const pythonArgs = {
  timeout: 25000,
  env: { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' },
}
const checks = await exec(python, ['tests/python_sdk.py'], pythonArgs)
process.stdout.write(checks.stdout)
process.stderr.write(checks.stderr)

// New connected operations must be considered by both client APIs.
const methods = Object.keys(schema.commands).filter((op) => {
  const { kind } = schema.commands[op]
  assert.ok(
    ['owner', 'query', 'publish', 'checkpoint', 'stream'].includes(kind),
    op,
  )
  return kind !== 'owner'
})
for (const op of methods) {
  const name =
    { 'status.set': 'setStatus', 'status.clear': 'clearStatus' }[op] ?? op
  assert.equal(typeof Radio.prototype[name], 'function', name)
}
await exec(
  python,
  [
    '-c',
    `
from stillchord import Radio
import sys
for op in sys.argv[1:]:
    name = {"status.set":"set_status","status.clear":"clear_status"}.get(op, op)
    assert callable(getattr(Radio, name)), name
`,
    ...methods,
  ],
  pythonArgs,
)
const lab = await launch(2)
const [one, two] = lab.pilots
const env = {
  ...pythonArgs.env,
  STILLCHORD_HOME: two.home,
  STILLCHORD_CHARACTER: two.id,
}
for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k]
env.PATH = ''
async function py(source, ...args) {
  const setup = `import sys
def no_subprocess(event, args):
    if event in ("subprocess.Popen", "os.exec", "os.system", "os.posix_spawn"):
        raise RuntimeError("Connected client attempted to launch a process")
sys.addaudithook(no_subprocess)
from stillchord import Radio, RadioError
client = Radio(consumer="planner")
`
  const { stdout } = await exec(python, ['-c', setup + source, ...args], {
    ...pythonArgs,
    env,
  })
  return stdout.trim()
}

try {
  const alice = new Radio({ character: one.id, home: one.home })
  const bob = new Radio({
    character: two.id,
    home: two.home,
    consumer: 'planner',
  })
  const first = await alice.hail('Survey', [two.id], 'First signal', {
    operation_id: 'first',
  })
  const second = await alice.hail('Survey', two.id, 'Second signal', {
    operation_id: 'second',
    attention: true,
  })
  await until(async () => [...(await bob.inbox({ hails: true }))].length === 2)
  const start = await bob.inbox({ limit: 1, hails: true })
  assert.equal([...start][0].id, first.data.id)
  const reply = await py(
    `
page = client.inbox(cursor=sys.argv[1])
assert page.page.next is None
message, = page
assert message.id == sys.argv[2] and message.attention
assert next(iter(client.message("Survey", message.id))).text == "Second signal"
client.ack("Survey", message=message.id)
try:
    client.hail("Survey", "Unknown participant", "Testing")
except RadioError as error:
    assert error.code
else:
    raise AssertionError("unknown recipient accepted")
client.set_status("Surveying", channel="Survey", ttl=60)
sent = client.reply("Survey", message.id, "Arrived", operation_id="reply1")
assert sent.data.status == "accepted"
print(sent.data.id)
`,
    start.page.next,
    second.data.id,
  )
  assert.equal((await bob.receipt('reply1')).data.id, reply)
  assert.deepEqual(
    [...(await bob.inbox())].map((m) => m.id),
    [first.data.id],
  )
  assert.equal(
    [...(await alice.roster('Survey'))].find((m) => m.id === two.id).status
      .text,
    'Surveying',
  )
  const echoed = await bob.reply('Survey', second.data.id, 'Arrived', {
    operation_id: 'reply1',
  })
  assert.equal(echoed.data.id, reply)
  const resume = await py(`
from contextlib import closing
with closing(client.events(hails=True)) as events:
    print(next(events)["resume"])
`)
  const latest = await alice.hail('Survey', [two.id], 'Resume test')
  await until(async () =>
    [...(await bob.inbox())].some((m) => m.id === latest.data.id),
  )
  assert.equal(
    await py(
      `
from contextlib import closing
with closing(client.events(resume=sys.argv[1])) as events:
    for event in events:
        if event["type"]=="message":
            assert event["replayed"] and "text" not in event
            print(event["id"])
            break
`,
      resume,
    ),
    latest.data.id,
  )
  const { stdout } = await exec(
    python,
    [resolve('stillchord.py'), 'inbox', '--consumer', 'planner', '--json'],
    { ...pythonArgs, env },
  )
  const envelope = JSON.parse(stdout)
  assert.deepEqual(
    envelope.data.items.map((m) => m.id),
    [first.data.id, latest.data.id],
  )
  console.log(
    'PASS native Python without Node on PATH, JS cursor handoff, shared progress, presence, reply deduplication and event resume',
  )
} finally {
  await lab.close()
}
