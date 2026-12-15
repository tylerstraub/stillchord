import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
const port = 8895,
  origin = 'http://127.0.0.1:' + port,
  ws = origin.replace('http', 'ws')
export async function fixture(
  temp,
  config = 'tests/fixture.jsonc',
  binary = process.env.STILLCHORD_BIN || 'target/debug/stillchord',
) {
  const worker = spawn(
    'node_modules/.bin/wrangler',
    [
      'dev',
      '--config',
      config,
      '--local',
      ...(config === 'tests/fixture.jsonc'
        ? ['--var', 'RECOVERY_TEST:yes']
        : []),
      '--ip',
      '127.0.0.1',
      '--port',
      String(port),
      '--persist-to',
      temp + '/state',
    ],
    { stdio: 'ignore' },
  )
  const processes = []
  async function until(fn) {
    for (let i = 0; i < 125; i++) {
      const result = await fn()
      if (result) return result
      await delay(80)
    }
    throw Error('Timed out: ' + fn.toString().slice(0, 150))
  }
  async function login(id) {
    const start = await fetch(origin + '/auth/login', { redirect: 'manual' })
    const state = new URL(start.headers.get('location')).searchParams.get(
      'state',
    )
    const callback = origin + '/auth/callback?code=' + id + '&state=' + state
    assert.equal((await fetch(callback)).status, 403)
    const res = await fetch(callback, {
      headers: { Cookie: '__Host-flow=' + state },
      redirect: 'manual',
    })
    assert.equal(res.status, 302)
    const cookie = res.headers.get('set-cookie').split(';')[0]
    const api = async (op, fields = {}, fail = false) => {
      const r = await fetch(origin + '/api', {
        headers: {
          Cookie: cookie,
          Origin: origin,
          'Content-Type': 'application/json',
        },
        method: op ? 'POST' : 'GET',
        body: op ? JSON.stringify({ op, ...fields }) : undefined,
      })
      const data = await r.json()
      assert.equal(r.ok, !fail, op + ' ' + (data.error || r.status))
      return op ? data.result : data
    }
    api.cookie = cookie
    return api
  }
  function radio(a) {
    const p = spawn(binary, ['run', a.id], {
      env: { ...process.env, XDG_STATE_HOME: temp },
      stdio: ['pipe', 'pipe', 'inherit'],
    })
    processes.push(p)
    const events = []
    createInterface({ input: p.stdout }).on('line', (line) =>
      events.push(JSON.parse(line)),
    )
    return {
      p,
      events,
      send: (msg) => p.stdin.write(JSON.stringify(msg) + '\n'),
      ready: (n) =>
        until(() =>
          events
            .findLast((x) => x.event === 'ready')
            ?.channels.some((c) => c.epoch === n),
        ),
      stop: async () => {
        const done = once(p, 'close')
        p.stdin.end()
        assert.equal((await done)[0], 0)
      },
    }
  }
  let requestNumber = 0
  async function query(client, op, fields = {}) {
    const request = String(++requestNumber)
    client.send({ op, request, ...fields })
    return until(() => client.events.find((x) => x.request === request))
  }
  function offline(id, ...requests) {
    return execFileSync(binary, ['inbox', id], {
      input: requests.map((r) => JSON.stringify(r)).join('\n') + '\n',
      env: { ...process.env, XDG_STATE_HOME: temp },
      encoding: 'utf8',
    })
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line))
  }
  async function pair(id, ticket, fail = false, oldRoot = null) {
    const p = spawn(binary, oldRoot ? ['pair', oldRoot] : ['pair'], {
      env: { ...process.env, XDG_STATE_HOME: temp },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    processes.push(p)
    const done = once(p, 'close')
    let output = ''
    p.stdout.on('data', (chunk) => (output += chunk))
    p.stderr.on('data', (chunk) => (output += chunk))
    p.stdin.end(ws + '|' + id + '|' + ticket + '\n')
    const [code] = await done
    assert.ok(!output.includes(ticket), 'pairing code leaked')
    assert.equal(code === 0, !fail, output.slice(-220))
    if (!fail)
      assert.equal(
        statSync(temp + '/stillchord/' + id + '.json').mode & 0o777,
        0o600,
      )
  }
  async function register(api, name) {
    const id = await api('register', { name })
    const first = await api('pair', { agent: id })
    await api('cancelPair', { agent: id })
    await pair(id, first, true)
    const code = await api('pair', { agent: id })
    await pair(id, code)
    await pair(id, code, true)
    return { id }
  }

  async function stop() {
    const active = [...processes, worker].filter(
      (p) => p.exitCode === null && p.signalCode === null,
    )
    const closed = Promise.all(active.map((p) => once(p, 'close')))
    for (const p of active) p.kill()
    await Promise.race([
      closed,
      delay(4000, undefined, { ref: false }).then(() => {
        throw Error('Fixture shutdown timed out')
      }),
    ])
  }
  try {
    await until(
      async () =>
        worker.exitCode === null &&
        (await fetch(origin + '/api')
          .then((r) => r.status === 401)
          .catch(() => false)),
    )
  } catch (error) {
    await stop()
    throw error
  }
  return {
    port,
    origin,
    ws,
    processes,
    binary,
    until,
    login,
    radio,
    query,
    offline,
    pair,
    register,
    stop,
  }
}
