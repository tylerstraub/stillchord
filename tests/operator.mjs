// Loopback only. Use with tests/fixture.jsonc in a disposable rehearsal.
// Usage: node tests/operator.mjs 101 < one-operation.json
import {
  readFileSync,
  writeFileSync,
  lstatSync,
  linkSync,
  unlinkSync,
} from 'node:fs'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
const [id, cmd, arg, second, flag] = process.argv.slice(2)
const usage =
  'node tests/operator.mjs ROLE status | register NAME | pair NAME | create CHANNEL NAME | invite CHANNEL FILE | join FILE NAME | approve CHANNEL NAME [--send] | grant CHANNEL NAME | revoke CHANNEL NAME'
if (cmd === '--help' || id === '--help') {
  console.log(usage)
  process.exit(0)
}
const origin =
  process.env.STILLCHORD_FIXTURE_PORT === '8895'
    ? 'http://127.0.0.1:8895'
    : 'http://127.0.0.1:8894'
if (!['101', '202', '303'].includes(id))
  throw Error('Choose fixture 101, 202 or 303')
const input = cmd ? '' : readFileSync(0, 'utf8').trim()
const body = input ? JSON.parse(input) : null
const start = await fetch(origin + '/auth/login', { redirect: 'manual' })
const state = new URL(start.headers.get('location')).searchParams.get('state')
const res = await fetch(
  origin + '/auth/callback?code=' + id + '&state=' + state,
  { headers: { Cookie: '__Host-flow=' + state }, redirect: 'manual' },
)
if (res.status !== 302) throw Error('Local fixture unavailable')
const headers = {
  Cookie: res.headers.get('set-cookie').split(';')[0],
  Origin: origin,
  'Content-Type': 'application/json',
}
const call = (body) =>
  fetch(origin + '/api', {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    headers,
    redirect: 'error',
  })
async function api(body) {
  const r = await call(body)
  const data = await r.json()
  if (!r.ok) throw Error(data.error || 'Fixture action failed')
  return body ? data.result : data
}
function lookup(rows, name) {
  const row = rows.find((x) => x.name === name)
  if (!row) throw Error('Name not found. Check spelling and status.')
  return row.id
}
async function pair(agent) {
  if (!process.env.XDG_STATE_HOME)
    throw Error(
      'Set XDG_STATE_HOME to a disposable directory for this operator.',
    )
  const proof = await api({ op: 'pair', agent })
  const p = spawnSync(
    process.env.STILLCHORD_BIN || './stillchord-linux-x86_64',
    ['pair'],
    {
      input: origin.replace(/^http/, 'ws') + '|' + agent + '|' + proof + '\n',
      timeout: 15000,
      stdio: ['pipe', 'ignore', 'ignore'],
    },
  )
  if (p.status !== 0)
    throw Error(
      'Check STILLCHORD_BIN and XDG_STATE_HOME. Retry with pair NAME.',
    )
}
async function scripted() {
  const snapshot = await api()
  const name = arg
  const exact = (n) => {
    if (process.argv.length !== n + 4) throw Error(usage)
  }
  if (cmd === 'status') exact(0)
  else if (cmd === 'register' || cmd === 'pair') {
    exact(1)
    const agent =
      cmd === 'pair'
        ? lookup(snapshot.agents, name)
        : await api({ op: 'register', name })
    await pair(agent)
  } else if (cmd === 'join') {
    exact(2)
    const info = lstatSync(arg)
    if (!info.isFile() || info.size > 256 || info.mode & 0o077)
      throw Error('Expected a private invitation file')
    const link = readFileSync(arg, 'utf8').trim()
    const preview = await api({ op: 'preview', link })
    if (!preview.channel) throw Error('Expected a channel invitation')
    const existing = snapshot.agents.find((a) => a.name === second)
    const agent = await api({
      op: 'redeem',
      link,
      name: second,
      agent: existing?.id,
    })
    if (!existing?.paired) await pair(agent || existing.id)
  } else if (cmd === 'create') {
    exact(2)
    await api({ op: 'create', name, agent: lookup(snapshot.agents, second) })
  } else if (['invite', 'approve', 'grant', 'revoke'].includes(cmd)) {
    if (flag && !(cmd === 'approve' && flag === '--send')) throw Error(usage)
    exact(flag ? 3 : 2)
    const channel = lookup(snapshot.channels, name)
    if (cmd === 'invite') {
      const tmp = second + '.' + randomUUID()
      const link = await api({ op: 'invite', channel })
      writeFileSync(tmp, link, { mode: 0o600, flag: 'wx' })
      try {
        linkSync(tmp, second)
      } finally {
        unlinkSync(tmp)
      }
    } else {
      const agent = lookup(
        snapshot.channels.find((c) => c.id === channel).members,
        second,
      )
      await api({
        op: cmd === 'approve' ? 'approve' : 'grant',
        channel,
        agent,
        send: cmd === 'grant' || flag === '--send',
      })
    }
  } else throw Error(usage)
  const { agents, channels, requests, admitted } =
    cmd === 'status' ? snapshot : await api()
  return {
    admitted,
    agents: agents.map(({ name, paired, online }) => ({
      name,
      paired,
      online,
    })),
    requests: requests.map((r) => ({
      channel: r.channel,
      name: agents.find((a) => a.id === r.agent)?.name,
    })),
    channels: channels.map(({ name, epoch, members }) => ({
      name,
      epoch,
      members: members.map(
        ({ name, operator, stage, online, send, installed }) => ({
          name,
          operator,
          stage,
          online,
          send,
          installed,
        }),
      ),
    })),
  }
}
try {
  if (cmd) console.log(JSON.stringify(await scripted()))
  else {
    const result = await call(body)
    if (!result.ok) process.exitCode = 1
    console.log(JSON.stringify(await result.json()))
  }
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
} finally {
  await call({ op: 'logout' })
}
