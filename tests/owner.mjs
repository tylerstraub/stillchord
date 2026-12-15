// Exercise real process boundaries, including a crash that skips shutdown.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { randomBytes } from 'node:crypto'
import { launch, until } from '../tools/lab.mjs'
import { read, write } from '../client/store.mjs'
import { select } from '../client/sdk.mjs'

const lab = await launch(1)
const [pilot] = lab.pilots
const env = {
  ...process.env,
  STILLCHORD_HOME: pilot.home,
  STILLCHORD_CHARACTER: pilot.id,
}
let owner

// Use async children throughout so the local gateway can keep serving requests.
// Never include the pairing input, local key or raw discovery in diagnostics.
async function cli(args, input = '', expected = 0) {
  const child = spawn(process.execPath, ['stillchord.mjs', ...args, '--json'], {
    env,
    timeout: 20000,
    killSignal: 'SIGKILL',
    stdio: ['pipe', 'pipe', 'inherit'],
  })
  const done = once(child, 'close')
  child.stdin.end(input)
  let data = ''
  for await (const chunk of child.stdout) data += chunk
  const [code] = await done
  assert.equal(code, expected, args[0] + ' exit code')
  const result = JSON.parse(data)
  assert.equal(result.ok, expected === 0)
  return result
}

async function start() {
  owner = spawn(
    process.execPath,
    ['stillchord.mjs', 'run', '--as', pilot.id, '--json'],
    {
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const lines = createInterface({ input: owner.stdout })
  const [line] = await once(lines, 'line', {
    signal: AbortSignal.timeout(10000),
  })
  assert.equal(JSON.parse(line).data.character, pilot.id)
  await until(async () => {
    const result = await cli(['status'])
    return result.data.items.some(
      (c) => c.id === lab.channel && c.state === 'ready',
    )
  })
}

async function crash() {
  if (!owner || owner.exitCode !== null || owner.signalCode !== null) return
  const done = once(owner, 'close')
  assert.ok(owner.kill('SIGKILL'))
  await done
}

try {
  await pilot.radio.close()
  const proof = await pilot.api('pair', { agent: pilot.id })
  const code = [lab.origin.replace('http:', 'ws:'), pilot.id, proof].join('|')
  const paired = await cli(['pair'], code + '\n')
  assert.equal(paired.data.id, pilot.id)
  assert.ok(!JSON.stringify(paired).includes(proof))
  const path = join(select(pilot.id, pilot.home).path, 'local.json')
  await start()

  for (const args of [['run'], ['channels', '--offline']]) {
    assert.equal((await cli(args, '', 4)).error.code, 'busy')
  }
  const channel = ['--channel', lab.channel]
  const sent = (
    await cli([
      'broadcast',
      ...channel,
      'Survey check',
      '--operation-id',
      'first',
    ])
  ).data
  assert.equal(sent.status, 'accepted')
  const first = read(path)
  write(path, { ...first, key: randomBytes(32).toString('base64url') })
  try {
    const rejected = await cli(
      ['broadcast', ...channel, 'Invalid local key'],
      '',
      4,
    )
    assert.equal(rejected.error.code, 'unavailable')
  } finally {
    write(path, first)
  }
  assert.equal((await cli(['history', ...channel])).data.items.length, 1)
  await crash()

  // A stale endpoint cannot serve a request. The lock must be releasable
  // without deleting discovery or touching the original journal.
  assert.equal((await cli(['status'], '', 4)).error.code, 'unavailable')
  const archive = (await cli(['history', ...channel, '--offline'])).data.items
  assert.deepEqual(
    archive.map((item) => item.id),
    [sent.id],
  )
  await start()
  const second = read(path)
  assert.ok(first.key !== second.key && first.generation !== second.generation)
  const receipt = (await cli(['receipt', 'first'])).data
  assert.equal(receipt.id, sent.id)
  assert.equal(receipt.status, 'accepted')
  const next = (await cli(['broadcast', ...channel, 'Still here'])).data
  assert.equal(next.seq, sent.seq + 1)
  console.log(
    'PASS CLI pairing, owner exclusion, PSK rejection, abrupt exit, offline inspection and restart',
  )
} finally {
  await crash()
  await lab.close()
}
