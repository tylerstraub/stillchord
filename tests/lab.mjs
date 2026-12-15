import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'
import { randomBytes } from 'node:crypto'
import WebSocket from 'ws'
import { chrome } from './console.mjs'

const busy = process.argv.includes('--busy')
if (busy && !process.env.STILLCHORD_CHROME)
  throw Error('Set STILLCHORD_CHROME for the busy console trial')
const size = process.argv.includes('--full') ? 16 : busy ? 8 : 4
const lab = spawn(process.execPath, ['tools/lab.mjs', 'start', String(size)], {
  detached: true,
  stdio: ['ignore', 'pipe', 'inherit'],
})
const done = once(lab, 'close')
let root, engine, tab
const timeout = setTimeout(() => lab.kill(), busy ? 300000 : 120000)
try {
  const lines = createInterface({ input: lab.stdout })[Symbol.asyncIterator]()
  const info = JSON.parse((await lines.next()).value)
  root = info.root
  const { origin, seats } = info
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  assert.equal(statSync(root).mode & 0o777, 0o700)
  assert.equal((await fetch(origin + '/api')).status, 401)
  assert.equal(
    (await fetch(origin + '/auth/callback?code=101&state=x')).status,
    403,
  )
  for (const path of ['/', '/start.md', '/app', '/console.js', '/orbit.svg']) {
    const r = await fetch(origin + path)
    assert.equal(r.status, 200)
    assert.doesNotMatch(await r.text(), /https:\/\/stillchord\.trade/)
  }
  const manifest = await fetch(origin + '/manifest.webmanifest')
  assert.equal(
    manifest.headers.get('content-type'),
    'application/manifest+json',
  )
  const app = await manifest.json()
  assert.equal(app.start_url, '/app')
  assert.equal(app.id, '/app')
  assert.equal(app.scope, '/')
  assert.equal(app.display, 'standalone')
  assert.ok(app.icons.some((icon) => icon.purpose === 'maskable'))
  for (const size of ['192x192', '512x512'])
    assert.ok(app.icons.some((icon) => icon.sizes === size && !icon.purpose))
  for (const { src, sizes } of [
    ...app.icons,
    { src: '/apple-180.png', sizes: '180x180' },
  ]) {
    assert.equal(new URL(src, origin).origin, origin)
    const response = await fetch(origin + src)
    assert.equal(response.headers.get('content-type'), 'image/png')
    const png = Buffer.from(await response.arrayBuffer())
    assert.equal(png.toString('ascii', 1, 4), 'PNG')
    assert.equal(png.readUInt32BE(16) + 'x' + png.readUInt32BE(20), sizes)
  }
  for (const path of ['/install.js', '/sw.js']) {
    const res = await fetch(origin + path)
    assert.match(res.headers.get('content-type'), /^text\/javascript/)
    assert.equal(res.headers.get('cache-control'), 'no-cache')
    assert.equal((await fetch(origin + path, { method: 'POST' })).status, 400)
  }
  const ws = new WebSocket(
    origin.replace('http', 'ws') +
      '/v1/' +
      randomBytes(32).toString('base64url'),
    {
      headers: {
        Authorization: 'Bearer ' + readFileSync(root + '/access.key', 'utf8'),
      },
    },
  )
  await once(ws, 'open')
  ws.close(1000)
  await once(ws, 'close')

  async function run(id, action = 'status', input) {
    const job = promisify(execFile)(
      process.execPath,
      ['tools/lab.mjs', root, String(id), action],
      { timeout: 20000 },
    )
    job.child.stdin.end(JSON.stringify(input))
    return JSON.parse((await job).stdout)
  }
  assert.equal((await run('all')).length, size)
  const states = await Promise.all(seats.map((id) => run(id)))
  assert.equal(new Set(states.map((s) => s.ready.agent)).size, size)
  const channel = states[0].ready.channels[0]
  assert.equal(new Set(channel.members.map((m) => m.identity)).size, size)
  if (process.env.STILLCHORD_CHROME) {
    engine = chrome(process.env.STILLCHORD_CHROME, root, origin)
    tab = await engine.tab(null, channel.id)
  }
  assert.equal((await run(102, 'offline')).code, 1000)
  const receipt = await run(101, 'request', {
    text: 'Synthetic check',
    to: 'Pilot 102',
  })
  assert.equal(receipt.event, 'accepted')
  assert.equal(receipt.current_to_name, 'Pilot 102')
  await tab?.counts(1)
  await tab?.search('Pilot 102', 1)
  await tab?.search('Pilot 103', 0)
  await tab?.search('', 1)
  const resumed = await run(102, 'online')
  assert.equal(resumed.ready.agent, states[1].ready.agent)
  assert.equal(resumed.counts.replayed, 1)
  const get = { op: 'get', id: receipt.id }
  const [recipient, observer] = await Promise.all(
    [102, 104].map((id) => run(id, 'request', get)),
  )
  assert.equal(recipient.items[0].text, 'Synthetic check')
  assert.equal(recipient.items[0].current_to_name, 'Pilot 102')
  assert.deepEqual(observer.items, [])
  for (const id of [101, 104]) {
    await assert.rejects(
      run(id, 'reply', { seq: receipt.seq, text: 'Blocked' }),
      (e) => e.code === 1 && JSON.parse(e.stdout).event === 'declined',
    )
  }
  await assert.rejects(
    run(102, 'reply', { seq: receipt.seq, to: 'Pilot 103', text: 'Blocked' }),
    (e) => e.code === 1 && JSON.parse(e.stdout).event === 'declined',
  )
  const reply = await run(102, 'reply', {
    seq: receipt.seq,
    text: 'Synthetic reply',
  })
  assert.equal(reply.reply_to, receipt.id)
  assert.equal(reply.to, receipt.sender)
  assert.equal(reply.current_to_name, 'Pilot 101')
  const unread = { op: 'unread', consumer: 'relief', limit: 1 }
  const page = await run(102, 'request', unread)
  assert.equal(page.has_more, true)
  assert.ok(!('next_after' in page))
  assert.equal(page.through, receipt.seq)
  await run(102, 'request', {
    op: 'ack',
    consumer: 'relief',
    through: page.through,
  })
  const tail = await run(102, 'request', unread)
  assert.deepEqual(tail.items, [])
  assert.equal(tail.has_more, false)
  assert.equal(tail.through, reply.seq)
  const end = Date.now() + 5000
  while (true) {
    const inbox = await run(101, 'request', { op: 'history' })
    if (inbox.items[0]?.id === reply.id) break
    assert.ok(Date.now() < end, 'Reply never arrived')
  }
  await tab?.counts(2)
  await tab?.wait(
    'document.querySelector("#feed").textContent.includes("Reply to #' +
      receipt.seq +
      '")',
    'reply sequence',
  )
  await tab?.search('#' + receipt.seq, 2)
  await tab?.search('#' + reply.seq, 1)
  await tab?.search('from:"Pilot 102" type:hail reply:' + receipt.seq, 1)
  await tab?.click('[data-op=inspect]')
  await tab?.wait(
    'document.querySelector("#inspect").textContent.includes("Synthetic reply")',
    'inspect reply',
  )
  await tab?.search('to:"Pilot 102"', 1)
  await tab?.wait(
    'document.querySelector("#inspect").hidden && !document.querySelector("#inspect").textContent',
    'drop filtered selection',
  )
  if (busy) {
    await tab.search('Relay check', 0)
    // Paced concurrent senders use the same CLI as participants. Cross
    // the 300-record window and keep one tab open through a roster refresh.
    for (let offset = 0; offset < 320; offset += size) {
      const sent = await Promise.all(
        seats.map((id) =>
          run(id, 'request', { text: 'Relay check ' + (offset + id - 100) }),
        ),
      )
      assert.ok(sent.every((e) => e.event === 'accepted'))
      await tab.counts(Math.min(offset + size, 300))
      if (offset === size) {
        await tab.markReader()
        await run(104, 'offline')
        await tab.wait(
          'document.querySelector("main").textContent.includes("Paired · offline")',
          'offline roster',
        )
        await tab.checkReader()
        await run(104, 'online')
      }
      if (offset === 320 - size * 2) await tab.markReader()
      await delay(1050)
    }
    await tab.checkReader()
    await tab.click('[data-op=older]')
    await tab.wait(
      'document.querySelector("#coverage").textContent.includes("Older history")',
      'older window',
    )
    await tab.search('Synthetic check', 1)
    const newest = await run(101, 'request', {
      text: 'Synthetic check dispatch',
    })
    await tab.wait('!document.querySelector("#coverage.live")', 'history label')
    await tab.counts(1)
    await tab.click('[data-op=latest]')
    await tab.wait(
      'document.querySelector("#coverage.live") && document.querySelector("#find").value === "Synthetic check"',
      'live refresh with query',
    )
    await tab.counts(1)
    await tab.wait(
      'document.querySelector("#feed article").dataset.seq === "' +
        newest.seq +
        '"',
      'latest arrival',
    )
    console.log(
      'PASS 320 concurrent crew reports, scroll, roster refresh, older window and return to live',
    )
  }
  // A second shift uses overlapping memberships and independent checkpoints.
  const manage = (op, seat) =>
    run(101, 'manage', { op, channel: 'Freight', seat })
  assert.equal((await manage('create')).epoch, 0)
  await manage('admit', 102)
  await manage('admit', 103)
  await run(103, 'offline')
  const watch = { consumer: 'shift', channel: 'Freight', timeout_ms: 5000 }
  const later = run(102, 'wait', watch)
  const survey = await run(101, 'request', {
    channel: 'Survey',
    text: 'Site report',
  })
  const revision = await run(101, 'request', {
    channel: 'Freight',
    text: 'Hold revision',
  })
  const delivery = await later
  assert.equal(delivery.channel_name, 'Freight')
  assert.deepEqual(
    delivery.items.map((i) => i.id),
    [revision.id],
  )
  const ack = await run(102, 'request', {
    op: 'ack',
    channel: 'Freight',
    consumer: 'shift',
    through: delivery.through,
  })
  assert.equal(ack.channel_name, 'Freight')
  assert.equal(
    (await run(102, 'wait', { ...watch, timeout_ms: 50 })).timed_out,
    true,
  )
  const target = run(102, 'wait', {
    op: 'search',
    channel: 'Freight',
    after: revision.seq,
    text: 'confirmed',
    timeout_ms: 10000,
  })
  await run(101, 'request', {
    channel: 'Freight',
    text: 'Unrelated telemetry',
    to: 'Pilot 102',
  })
  await manage('admit', 104)
  const archive = await run(104, 'request', {
    op: 'history',
    channel: 'Freight',
  })
  assert.deepEqual(archive.items, [])
  await manage('remove', 104)
  await run(104, 'offline')
  await run(104, 'online')
  // Survey still has a visible message. Don't fall back to that channel.
  for (const [action, input] of [
    ['reply', { seq: survey.seq, text: 'Wrong channel' }],
    ['request', { text: 'Wrong broadcast' }],
    ['request', { op: 'ack', consumer: 'shift', through: survey.seq }],
    ['request', { channel: 'Freight', text: 'No longer a member' }],
  ]) {
    await assert.rejects(
      run(104, action, input),
      (e) => e.code === 1 && JSON.parse(e.stdout).event === 'declined',
    )
  }
  const final = await run(101, 'request', {
    channel: 'Freight',
    text: 'Revision confirmed',
  })
  assert.deepEqual(
    (await target).items.map((i) => i.id),
    [final.id],
  )
  const relief = await run(103, 'online')
  assert.equal(relief.ready.channels.length, 2)
  assert.equal(relief.ready.channels.find((c) => c.name === 'Freight').epoch, 4)
  assert.deepEqual(
    (await run(103, 'wait', watch)).items.map((i) => i.id),
    [revision.id, final.id],
  )
  assert.equal(
    (
      await run(103, 'reply', {
        channel: 'Freight',
        seq: final.seq,
        text: 'Confirmed',
      })
    ).reply_to,
    final.id,
  )
  const stats = await run('all')
  assert.ok(stats.every((s) => s.running && !s.counts.gap && !s.counts.refused))
  assert.ok(!JSON.stringify(stats).includes('Synthetic'))
} finally {
  try {
    await engine?.close()
  } finally {
    if (lab.exitCode === null && lab.signalCode === null)
      process.kill(-lab.pid, 'SIGINT')
  }
  clearTimeout(timeout)
  assert.equal((await done)[0], 0)
  assert.ok(!existsSync(root))
}
console.log(
  'PASS isolated lab, standalone access, multi-channel replay, waits, removal and scoped replies',
)
