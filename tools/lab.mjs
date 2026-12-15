// Coordinator runs "start". Each trusted participant gets a directory and seat.
import { createServer, createConnection } from 'node:net'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { fork } from 'node:child_process'
import { Radio, until } from './lab/radio.mjs'
import { login, manage, memberships } from './lab/operator.mjs'

async function seed(root, origin, count, radios, signal) {
  const owner = await login(origin, 101)
  let channel
  for (let i = 0; i < count; i++) {
    signal.throwIfAborted()
    if (count > 4) console.error('Connecting radio', i + 1, 'of', count)
    const seat = 101 + i
    const api = i ? await login(origin, seat) : owner
    const name = 'Pilot ' + seat
    const agent = i
      ? await api('redeem', { name, link: await owner('invite', { channel }) })
      : await api('register', { name })
    const proof = await api('pair', { agent })
    const radio = new Radio(
      root,
      seat,
      agent,
      origin.replace('http', 'ws'),
      proof,
    )
    radios.push(radio)
    if (!i) channel = await owner('create', { name: 'Survey', agent })
    else {
      await owner('approve', { channel, agent, send: true })
      await api('logout')
    }
    await until(() => {
      signal.throwIfAborted()
      return radios.every((r) => {
        if (!r.child) throw Error('Radio exited during setup: ' + r.seat)
        const c = r.ready?.channels.find((c) => c.id === channel)
        return (
          c?.epoch === i &&
          c.send &&
          c.members.length === i + 1 &&
          c.members.every((m) => m.online && m.installed === i)
        )
      })
    })
    // Leave room for the moderator's commit and installation frames.
    if (count > 4 && i + 1 < count) await delay(1000, undefined, { signal })
  }
  await owner('logout')
}

async function serve(count) {
  if (!Number.isInteger(count) || count < 1 || count > 16)
    throw Error('Choose 1–16 radios')
  process.umask(0o077)
  const root = mkdtempSync('/tmp/stillchord-')
  const radios = []
  const controller = new AbortController()
  const { signal } = controller
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
  for (const event of signals) process.on(event, () => controller.abort())
  let worker,
    exited,
    origin,
    managing = false
  const server = createServer((socket) => {
    socket.on('error', () => socket.destroy())
    socket.setTimeout(80000, () => socket.destroy())
    let data = ''
    socket.setEncoding('utf8')
    socket.on('data', async (chunk) => {
      data += chunk
      if (data.length > 64000) return socket.destroy()
      if (!data.includes('\n')) return
      socket.pause()
      try {
        const { seat, action, input } = JSON.parse(data)
        if (seat === 'all' && action === 'status') {
          const result = radios.map((r) => ({
            seat: r.seat,
            running: !!r.child,
            channel_required: r.seen.size > 1,
            code: r.code,
            counts: r.counts,
            channels: r.ready?.channels.map(({ name, epoch, send }) => ({
              name,
              epoch,
              send,
            })),
          }))
          return socket.end(JSON.stringify({ result }))
        }
        const radio = radios.find((r) => r.seat === seat)
        if (!radio) throw Error('Unknown operator')
        let result
        if (action === 'manage') {
          if (seat !== 101 || managing)
            throw Error('Use seat 101 for one membership change at a time')
          managing = true
          try {
            result = await manage(origin, radios, input)
          } finally {
            managing = false
          }
        } else {
          const expected =
            action === 'online' ? await memberships(origin, radio) : []
          result = await radio.command(action, input, expected)
        }
        socket.end(JSON.stringify({ result }))
      } catch (e) {
        socket.end(JSON.stringify({ error: e.message }))
      }
    })
  })
  try {
    // Keep workerd alive through terminal Ctrl-C until the radios sign off.
    worker = fork('tools/lab/gateway.mjs', [root], { detached: true })
    exited = once(worker, 'exit')
    const failure = exited.then(() => {
      throw Error('Local gateway exited')
    })
    const [url] = await Promise.race([once(worker, 'message'), failure])
    origin = url
    await seed(root, origin, count, radios, signal)
    signal.throwIfAborted()
    server.listen(root + '/control.sock')
    await once(server, 'listening')
    console.log(
      JSON.stringify({
        root,
        origin,
        console: origin + '/app',
        channel: 'Survey',
        seats: radios.map((r) => r.seat),
      }),
    )
    if (!signal.aborted) await Promise.race([once(signal, 'abort'), failure])
  } catch (e) {
    if (!signal.aborted) throw e
  } finally {
    server.close()
    const stopped = await Promise.allSettled(radios.map((r) => r.stop()))
    try {
      if (worker?.connected) worker.disconnect()
      if (exited && (await exited)[0] !== 0)
        throw Error('Gateway shutdown failed')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
    if (stopped.some((s) => s.status === 'rejected'))
      throw Error('Radio shutdown failed')
  }
}

async function client(root, id, action = 'status') {
  if (!/^\/tmp\/stillchord-[a-zA-Z0-9]{6}$/.test(root) || !id)
    throw Error(
      'Usage: node tools/lab.mjs ROOT SEAT [status|offline|online|request|reply|manage|wait]',
    )
  const input = ['request', 'reply', 'manage', 'wait'].includes(action)
    ? JSON.parse(readFileSync(0, 'utf8'))
    : undefined
  const socket = createConnection(root + '/control.sock')
  socket.write(
    JSON.stringify({ seat: id === 'all' ? id : Number(id), action, input }) +
      '\n',
  )
  let data = ''
  socket.setEncoding('utf8')
  for await (const chunk of socket) data += chunk
  const { error, result } = JSON.parse(data)
  if (error) throw Error(error)
  console.log(JSON.stringify(result))
  if (['refused', 'declined'].includes(result.event)) process.exitCode = 1
}

const [mode, ...args] = process.argv.slice(2)
try {
  if (mode === 'start') await serve(Number(args[0] ?? 3))
  else await client(mode, ...args)
} catch (e) {
  if (mode !== 'start' && ['ENOENT', 'ECONNREFUSED'].includes(e.code))
    console.error(
      'Lab unavailable. Check the launcher is running and use its current root.',
    )
  else console.error(e.message)
  process.exitCode = 1
}
