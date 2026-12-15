// Put a real TLS owner boundary around a deterministic synthetic fixture.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtempSync, rmSync } from 'node:fs'
import schema from '../stillchord_contract/commands.json' with { type: 'json' }
import { validate } from '../client/args.mjs'
import { hash, root, write, read } from '../client/store.mjs'
import { serve } from '../client/ipc.mjs'

const python = execFileSync(
  process.platform === 'win32' ? 'python' : 'python3',
  ['-c', 'import sys;print(sys.executable)'],
  { encoding: 'utf8' },
).trim()
const home = mkdtempSync(join(tmpdir(), 'stillchord-cli-'))
const id = randomUUID(),
  name = 'Mira Sol',
  origin = 'wss://fixture.invalid'
const path = root(join(home, hash(origin + '|' + id)))
const env = {
  ...process.env,
  STILLCHORD_HOME: home,
  STILLCHORD_CHARACTER: id,
  PYTHONUTF8: '1',
}
for (const key of Object.keys(env))
  if (key.toUpperCase() === 'PATH') delete env[key]
env.PATH = ''

const fixture = {
  id,
  request(op, args) {
    validate(op, args)
    if (schema.commands[op].options.includes('consumer'))
      args.consumer ??= 'primary'
    if (args.id === 'private')
      throw Object.assign(Error('Access denied.'), {
        code: 'permission_denied',
      })
    const answer = {
      v: 1,
      ok: true,
      op,
      character: id,
      data: { items: [{ text: 'Probe 🚀\n\u001b[1m\u202e', args }] },
    }
    if (op === 'inbox')
      answer.page = {
        returned: 1,
        stop: 'bytes',
        more: 'yes',
        next: 'p.sample',
      }
    if (op === 'receipt') {
      answer.data = {
        operation_id: args.operation_id,
        status: 'accepted',
        items: [],
      }
      answer.page = { returned: 0, stop: 'end', more: 'no', next: null }
    }
    if (op === 'history') {
      answer.channel = 'room'
      answer.data.items[0].channel = 'room'
    }
    if (op === 'status.clear') {
      answer.ok = false
      answer.error = {
        code: 'partial',
        message: 'Inspect receipt.',
        retryable: false,
      }
    }
    return answer
  },
  subscribe(args, send) {
    validate('events', args)
    send({ v: 1, type: 'snapshot', character: id, args })
    send({ v: 1, type: 'closed', character: id })
    return () => {}
  },
}

async function run(py, argv, input) {
  const child = spawn(
    py ? python : process.execPath,
    [py ? 'stillchord.py' : 'stillchord.mjs', ...argv],
    { env, timeout: 10000 },
  )
  let stdout = '',
    stderr = ''
  child.stdout.setEncoding('utf8').on('data', (piece) => (stdout += piece))
  child.stderr.setEncoding('utf8').on('data', (piece) => (stderr += piece))
  const done = once(child, 'close')
  child.stdin.end(input)
  const [exit] = await done
  assert.ok(Number.isInteger(exit), stderr)
  assert.doesNotMatch(stderr, /Traceback|ExperimentalWarning/)
  if (argv.includes('--json')) {
    const records = stdout
      .trim()
      .split('\n')
      .map((raw) => {
        const value = JSON.parse(raw)
        delete value.request_id
        return value
      })
    return { exit, records }
  }
  return { exit, stdout: stdout.replaceAll('\r\n', '\n') }
}
async function compare(args, exit = 0, input = '') {
  const [js, py] = await Promise.all([
    run(false, args, input),
    run(true, args, input),
  ])
  if (js.stdout?.includes('CONTINUE ')) {
    assert.match(js.stdout, /CONTINUE node stillchord\.mjs /)
    assert.match(py.stdout, /CONTINUE python3? -m stillchord /)
    py.stdout = py.stdout.replace(
      /CONTINUE python3? -m stillchord /,
      'CONTINUE node stillchord.mjs ',
    )
  }
  assert.deepEqual(py, js, args.join(' '))
  assert.equal(js.exit, exit, args.join(' '))
  return js
}

let close
try {
  write(join(path, 'paired.json'), { id, name, origin })
  const stopped = await compare(['status', '--as', id, '--json'], 4)
  assert.equal(stopped.records[0].error.code, 'not_running')
  assert.match(stopped.records[0].error.message, /node stillchord\.mjs run --as/)
  close = await serve(path, fixture)
  await compare(['--help'])
  const missing = await compare(['status', '--as', '102', '--json'], 2)
  assert.equal(missing.records[0].error.code, 'unknown_character')
  const scoped = await compare(['history', '--channel', 'Survey'])
  assert.equal(scoped.stdout.match(/channel="room"/g).length, 1)
  const receipt = await compare(['receipt', 'notice'])
  assert.match(receipt.stdout, /accepted/)
  assert.doesNotMatch(receipt.stdout, /0 returned/)
  assert.equal(
    (await compare(['receipt', 'notice', '--json'])).records[0].page.returned,
    0,
  )
  const { product, wire, local } = schema.version
  assert.equal(
    (await compare(['--version'])).stdout,
    `STILLCHORD ${product}\nWire protocol ${wire}\nLocal contract ${local}\n`,
  )
  assert.deepEqual((await compare(['--version', '--json'])).records, [
    { v: local, ok: true, op: 'version', data: schema.version },
  ])
  for (const op of Object.keys(schema.commands)) {
    const { stdout } = await compare([...op.split('.'), '--help'])
    if (schema.commands[op].options.includes('cursor'))
      assert.match(stdout, /Omit IDs, filters, --limit and --max-bytes/)
    if (!schema.commands[op].options.includes('fields')) continue
    assert.match(stdout, /case-insensitive substring/)
    assert.match(stdout, /sender_name/)
    assert.match(stdout, /message ID --channel CHANNEL/)
  }
  await compare(['--json', 'inbox', '--limit', '0'], 2)
  await compare(['status', '--json', '--json'], 2)
  await compare(['history', '--json'], 2)
  await compare(['hail', '--channel', 'Survey', 'hello', '--json'], 2)
  await compare(['reply', 'm1', '--json'], 2)
  await compare([
    'history',
    '--channel=Survey',
    '--to=Mira',
    '--search=--arrival',
    '--fields',
    'sender,text',
    '--since',
    '3h',
    '--json',
  ])
  const page = await compare([
    'inbox',
    '--consumer',
    'planner',
    '--attention',
    '--hails',
    '--limit',
    '1',
  ])
  assert.match(page.stdout, /CONTINUE node stillchord\.mjs inbox/)
  const invalid = await compare(
    ['roster', '--channel', 'Survey', '--consumer', 'planner'],
    2,
  )
  assert.match(invalid.stdout, /Remove --consumer from roster/)
  assert.doesNotMatch(page.stdout, /[\x1b\u202e]/)
  const send = await compare(
    [
      'hail',
      '--as',
      name,
      '--channel',
      'Survey',
      '--to',
      'Mira',
      '--to',
      'Kael',
      '--attention',
      '--operation-id',
      'hello',
      '--stdin',
      '--json',
    ],
    0,
    'Survey 🚀',
  )
  assert.deepEqual(send.records[0].data.items[0].args.to, ['Mira', 'Kael'])
  assert.equal(send.records[0].data.items[0].args.text, 'Survey 🚀')
  await compare([
    'reply',
    'm1',
    '--broadcast',
    '--channel',
    'Survey',
    '--json',
    '--',
    '--data',
  ])
  await compare([
    'ack',
    '--channel',
    'Survey',
    '--consumer',
    'planner',
    '--expired-through',
    '20',
    '--json',
  ])
  const status = await compare([
    'status',
    'set',
    '--ttl=2h',
    '--all',
    'On station',
    '--json',
  ])
  assert.equal(status.records[0].data.items[0].args.ttl, 7200)
  await compare(['status', 'clear', '--all', '--json'], 6)
  await compare(['message', 'private', '--channel', 'Survey', '--json'], 3)
  const events = await compare([
    'events',
    '--attention',
    '--from',
    'Pilot',
    '--json',
  ])
  assert.deepEqual(
    events.records.map((x) => x.type),
    ['snapshot', 'closed'],
  )
  const discovery = join(path, 'local.json')
  const actual = read(discovery)
  write(discovery, { ...actual, key: 'A'.repeat(43) })
  const rejected = await run(true, ['status', '--json'])
  assert.equal(rejected.exit, 4)
  assert.equal(rejected.records[0].error.code, 'unavailable')
  console.log(
    'PASS native Python and Node commands, bounded output, typed errors, event stream and TLS rejection',
  )
} finally {
  close?.()
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
