import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { parse, validate, render, exitCode } from '../client/cli.mjs'
import { query, expire } from '../client/query.mjs'

const now = Date.now()
function fixture() {
  const c = {
    id: 'g',
    profile: 'p',
    name: 'Survey',
    members: [
      { id: 'u', name: 'Pilot' },
      { id: 'v', name: 'Mira' },
    ],
    local: 0,
    state: 'ready',
    observed: 0,
    send: true,
  }
  return {
    id: 'u',
    name: 'Pilot',
    origin: 'wss://example.invalid',
    running: true,
    gateway: { state: 'connected' },
    channels: { g: c },
    messages: [],
    receipts: {},
    progress: {},
    cursors: {},
  }
}
function add(s, extras = {}, channel = 'g') {
  const c = s.channels[channel]
  const seq = ++c.local
  c.observed = seq
  s.messages.push({
    id: 'm' + seq,
    profile: c.profile,
    channel,
    seq,
    timestamp: now + seq,
    sender: 'v',
    origin: 'character',
    to: [],
    text: 'Hello',
    reply_to: null,
    attention: false,
    ...extras,
  })
}
function checkBudget(out, max) {
  for (const json of [false, true])
    assert.ok(Buffer.byteLength(render(out, json) + '\n') <= max)
  assert.deepEqual(JSON.parse(render(out, true)), out)
}

test('command parsing and SDK validation agree', () => {
  assert.deepEqual(
    parse([
      '--as',
      'Ada',
      'hail',
      '--channel',
      'g',
      '--to',
      'b',
      'Hi',
      '--to',
      'c',
      '--attention',
      '--operation-id',
      'a1',
    ]),
    {
      op: 'hail',
      args: {
        as: 'Ada',
        channel: 'g',
        text: 'Hi',
        to: ['b', 'c'],
        attention: true,
        operation_id: 'a1',
      },
    },
  )
  assert.equal(
    parse(['status', 'set', '--ttl', '2h', '--all', 'Survey']).args.ttl,
    7200,
  )
  assert.equal(
    parse(['history', '--channel', 'g', '--to', 'b', '--limit', '20']).args.to,
    'b',
  )
  for (const args of [
    ['history'],
    ['broadcast', 'No'],
    ['history', '--channel', 'g', '--limit', '101'],
    ['hail', '--to', 'b', '--to', 'b', '--channel', 'g', 'text'],
    ['status', 'clear', '--channel', 'g', '--all'],
    ['ack', '--channel', 'g'],
    ['status', '--json', '--json'],
    ['history', '--cursor', 'cursor', '--search', 'x'],
    ['status', '--__proto__'],
    ['toString'],
    ['list', '--operator'],
    ['status', 'set', '--all', 'A\nB'],
  ])
    assert.throws(() => parse(args), { code: 'invalid_arguments' })
  for (const args of [
    { channel: 'g', sort: 'later' },
    { channel: 'g', since: '2026-02-31T00:00:00Z' },
    { channel: 'g', limit: '5' },
    { channel: 'g', from: 42 },
    { channel: 'g', extra: 1 },
  ])
    assert.throws(() => validate('history', args), {
      code: 'invalid_arguments',
    })
  assert.equal(exitCode({ ok: false, error: { code: 'partial' } }), 6)
})

test('Python adapter and Node parse identical direct commands', () => {
  const python = process.platform === 'win32' ? 'python' : 'python3'
  for (const args of [
    ['inbox', '--help'],
    ['inbox', '--limit', '0', '--json'],
  ]) {
    const run = (cmd, file) =>
      spawnSync(cmd, [file, ...args], { encoding: 'utf8' })
    const a = run(process.execPath, 'stillchord.mjs'),
      b = run(python, 'stillchord.py')
    assert.equal(a.status, args.includes('--help') ? 0 : 2)
    assert.equal(b.status, a.status, b.stderr)
    assert.equal(b.stdout, a.stdout)
  }
})

test('history is complete, inbox filters by audience, controls are escaped', () => {
  const s = fixture()
  add(s, { text: 'unrelated', to: ['other'] })
  add(s, { text: '\x1B[5mArrival\n', to: ['other', 'u'], attention: true })
  add(s, { sender: 'u' })
  add(s, { reply_to: 'm1', origin: 'operator' })
  const out = query(s, 'history', { channel: 'Survey' })
  assert.equal(out.page.returned, 4)
  assert.doesNotMatch(render(out), /\x1B/)
  const found = query(s, 'inbox', {
    hails: true,
    attention: true,
    from: 'Mira',
    to: 'Pilot',
    search: 'arrival',
    since: '2h',
    fields: 'text',
  })
  assert.equal(found.page.returned, 1)
  assert.equal(found.data.items[0].id, 'm2')
  assert.equal(found.data.items[0].sender, undefined)
  assert.equal(found.data.ack_page, undefined)
  assert.equal(
    query(s, 'inbox', { reply_to: 'm1', operator: true }).data.items[0].id,
    'm4',
  )
  assert.equal(query(s, 'inbox').page.returned, 2)
  assert.deepEqual(s.progress, {})
})

test('cursor freezes history, protects caller and membership, advances through empty scans', () => {
  const s = fixture()
  for (let n = 0; n < 512; n++) add(s)
  add(s, { text: 'match' })
  const first = query(
    s,
    'history',
    { channel: 'g', sort: 'oldest', search: 'match' },
    { caller: 'planner' },
  )
  const cursor = first.page.next
  assert.equal(first.page.returned, 0)
  assert.equal(first.page.stop, 'scan')
  assert.equal(first.page.more, 'unknown')
  add(s, { text: 'match' })
  const next = (caller, args = { cursor }) =>
    query(s, 'history', args, { caller })
  assert.deepEqual(
    next('planner').data.items.map((m) => m.seq),
    [513],
  )
  assert.throws(() => next('someone'), { code: 'invalid_cursor' })
  assert.throws(() => next('planner', { cursor: cursor + 'X' }), {
    code: 'invalid_cursor',
  })
  s.channels.g.profile = 'other'
  assert.throws(() => next('planner'), { code: 'invalid_cursor' })
})

test('budgets include metadata and human continuation. Body expansion is lossless', () => {
  const s = fixture()
  const text = '🚀\0\n'.repeat(1200)
  for (let n = 0; n < 25; n++) add(s, { text })
  const max = 1024
  let out = query(
    s,
    'history',
    { max_bytes: max, channel: 'g' },
    { request_id: 'r' },
  )
  const seen = []
  do {
    checkBudget(out, max)
    for (const row of out.data.items) {
      seen.push(row.seq)
      assert.deepEqual(row.truncated, ['text'])
    }
    out =
      out.page.next &&
      query(s, 'history', { cursor: out.page.next }, { request_id: 'r' })
  } while (out)
  assert.deepEqual(
    seen,
    Array.from({ length: 25 }, (_, i) => 25 - i),
  )
  let body = ''
  let args = { channel: 'g', id: 'm1', max_bytes: max }
  while (args) {
    out = query(s, 'message', args)
    checkBudget(out, max)
    const [item] = out.data.items
    assert.equal(item.offset, [...body].length)
    assert.ok(item.text.length)
    body += item.text
    args = out.page.next && { cursor: out.page.next }
  }
  assert.equal(body, text)
})

test('acknowledgments survive restart, isolate consumers and do not skip pending work', () => {
  let s = fixture()
  for (let n = 0; n < 75; n++) add(s)
  const base = { channel: 'g', consumer: 'planner' }
  const incoming = () => query(s, 'inbox', { ...base, limit: 40 }).data
  const ack = (params) => query(s, 'ack', { ...base, ...params }).data.through
  const token = incoming().ack_page
  assert.equal(ack({ page: token }), 40)
  assert.equal(ack({ page: token }), 40)
  assert.equal(ack({ message: 'm75' }), 40)
  s = structuredClone(s)
  const { items, ack_page } = incoming()
  assert.equal(items.length, 34)
  assert.equal(items[0].seq, 41)
  assert.equal(items.at(-1).seq, 74)
  assert.equal(query(s, 'history', base).data.items[0].handled, true)
  assert.throws(() => query(s, 'ack', { channel: 'g', page: ack_page }), {
    code: 'invalid_cursor',
  })
  assert.equal(ack({ page: ack_page }), 75)
  assert.equal(query(s, 'inbox', { channel: 'g' }).data.items[0].seq, 1)
  s.channels.g.state = 'gap'
  assert.throws(() => ack({ message: 'm4' }), { code: 'history_lost' })
})

test('expiry, cache projections and batch results', () => {
  const s = fixture()
  add(s, { timestamp: now - 31 * 86400000 })
  add(s)
  expire(s, now)
  assert.equal(s.messages.length, 1)
  const row = query(s, 'status').data.items[0]
  assert.equal(row.unread, null)
  assert.equal(row.expired_through, 1)
  assert.equal(query(s, 'inbox', { channel: 'g' }).data.ack_page, undefined)
  s.channels.g.members[0].online = true
  s.channels.g.members[0].status = {
    text: 'At station',
    set: now,
    expires: now + 60000,
  }
  assert.equal(
    query(s, 'roster', { channel: 'g' }).data.items[0].status.text,
    'At station',
  )
  s.receipts.r1 = {
    operation_id: 'r1',
    fingerprint: 'private',
    status: 'partial',
    timestamp: now,
    items: [
      { channel: 'g', status: 'accepted' },
      { channel: 'g2', status: 'denied' },
    ],
  }
  const one = query(s, 'receipt', { operation_id: 'r1', limit: 1 })
  assert.equal(one.data.status, 'partial')
  assert.equal(
    query(s, 'receipt', { cursor: one.page.next }).data.items[0].channel,
    'g2',
  )
  assert.doesNotMatch(
    JSON.stringify([one, query(s, 'receipts', { channel: 'g' })]),
    /private/,
  )
})

test('list pages across fresh invocations without exposing paths', () => {
  const s = {
    id: 'local',
    pairings: [{ id: 'a', path: 'secret' }, { id: 'b' }],
  }
  const first = query(s, 'list', { limit: 1 })
  assert.doesNotMatch(JSON.stringify(first), /secret/)
  assert.equal(
    query(structuredClone(s), 'list', { cursor: first.page.next }).data.items[0]
      .id,
    'b',
  )
  s.pairings.push({ id: 'c' })
  assert.throws(() => query(s, 'list', { cursor: first.page.next }), {
    code: 'invalid_cursor',
  })
})

test('hidden and processed prefixes do not strand contiguous acknowledgments', () => {
  const s = fixture()
  for (let n = 0; n < 550; n++) add(s, { to: ['other'] })
  add(s)
  const first = query(s, 'inbox', { channel: 'g' })
  assert.equal(first.data.items[0].seq, 551)
  assert.equal(
    query(s, 'ack', { channel: 'g', page: first.data.ack_page }).data.through,
    551,
  )
  for (let n = 0; n < 550; n++) add(s, { sender: 'u' })
  add(s)
  const second = query(s, 'inbox', { channel: 'g' })
  assert.equal(second.data.items[0].seq, 1102)
  assert.equal(
    query(s, 'ack', { channel: 'g', page: second.data.ack_page }).data.through,
    1102,
  )
})

test('only exact expired coverage can be explicitly reconciled', () => {
  const s = fixture()
  for (let n = 0; n < 3; n++) add(s, { timestamp: now - 31 * 86400000 })
  add(s)
  expire(s, now)
  const scope = { consumer: 'reader', channel: 'g' }
  const reset = (n) => query(s, 'ack', { ...scope, expired_through: n })
  assert.equal(
    parse(['ack', '--channel', 'g', '--expired-through', '3']).args
      .expired_through,
    3,
  )
  assert.throws(() => reset(2), { code: 'history_lost' })
  assert.throws(() => reset(4), { code: 'history_lost' })
  assert.equal(reset(3).data.through, 3)
  assert.equal(reset(3).data.through, 3)
  assert.ok(query(s, 'inbox', scope).data.ack_page)
  assert.equal(query(s, 'status').data.items[0].unread, null)
  assert.equal(
    query(s, 'status', { consumer: 'reader' }).data.items[0].unread,
    1,
  )
})

test('multi-channel queries merge stable snapshots and reject wrong consumer', () => {
  const s = fixture()
  s.channels.h = { ...s.channels.g, id: 'h', profile: 'h1', name: 'Beacon' }
  add(s, { timestamp: now })
  add(s, { timestamp: now }, 'h')
  add(s, { timestamp: now + 1 })
  add(s, { timestamp: now + 2 }, 'h')
  const first = query(s, 'inbox', { limit: 2, consumer: 'pilot' })
  assert.deepEqual(
    first.data.items.map((m) => m.channel),
    ['g', 'h'],
  )
  assert.equal(first.data.ack_page, undefined)
  const args = { cursor: first.page.next, consumer: 'pilot' }
  assert.throws(() => query(s, 'inbox', { ...args, consumer: 'other' }), {
    code: 'invalid_cursor',
  })
  add(s, { timestamp: now - 1 })
  const second = query(s, 'inbox', args)
  assert.deepEqual(
    second.data.items.map((m) => [m.channel, m.seq]),
    [
      ['g', 2],
      ['h', 2],
    ],
  )
  assert.equal(second.page.next, null)
  delete s.channels.h
  assert.throws(() => query(s, 'inbox', args), { code: 'invalid_cursor' })
})

test('page budgets include complete envelopes for list, status, roster, receipts and inbox', () => {
  const s = fixture()
  s.pairings = []
  for (let n = 0; n < 40; n++) {
    const id = 'pilot' + n
    s.pairings.push({ id, name: id, gateway: 'wss://example.invalid' })
    s.receipts[id] = {
      operation_id: id,
      channel: 'g',
      status: 'accepted',
      timestamp: now + n,
    }
    s.channels.g.members.push({ id, name: id })
    s.channels[id] = { ...s.channels.g, id, profile: id }
    add(s, { text: 'Arrival'.repeat(30) })
  }
  for (const op of [
    'list',
    'status',
    'channels',
    'roster',
    'receipts',
    'inbox',
  ]) {
    const scoped = ['roster', 'inbox'].includes(op) ? { channel: 'g' } : {}
    let args = { max_bytes: 1024, ...scoped }
    let count = 0
    while (args) {
      const response = query(s, op, args)
      checkBudget(response, 1024)
      count += response.data.items.length
      args = response.page.next ? { cursor: response.page.next } : null
      assert.ok(count <= 42)
    }
    assert.equal(
      count,
      op === 'roster' ? 42 : ['status', 'channels'].includes(op) ? 41 : 40,
    )
  }
})

test('expiry while paging reports unavailable history separately from a malformed cursor', () => {
  const s = fixture()
  add(s, { timestamp: now - 31 * 86400000 })
  add(s)
  const first = query(s, 'history', { channel: 'g', limit: 1 })
  expire(s, now)
  assert.throws(() => query(s, 'history', { cursor: first.page.next }), {
    code: 'history_lost',
  })
})

test('search includes partial matches beyond previews and supports compact fields', () => {
  const s = fixture()
  add(s, { text: 'x'.repeat(170) + ' Manifest K72 rev 2' })
  add(s, { text: 'Manifest K720 rev 3' })
  const args = { channel: 'g', search: 'k72', fields: 'text' }
  const rows = query(s, 'history', args).data.items
  assert.deepEqual(
    rows.map((m) => m.id),
    ['m2', 'm1'],
  )
  assert.deepEqual(rows[1].truncated, ['text'])
  assert.equal(rows[1].sender, undefined)
  const exact = query(s, 'history', { ...args, search: 'K72 rev' })
  assert.deepEqual(
    exact.data.items.map((m) => m.id),
    ['m1'],
  )
  assert.throws(
    () => query(s, 'history', { ...args, fields: 'body' }),
    /Unknown field.*sender_name.*text/,
  )
})
