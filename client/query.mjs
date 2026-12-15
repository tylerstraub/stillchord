import schema from '../stillchord_contract/commands.json' with { type: 'json' }
import { fail, instant, validate } from './args.mjs'
import {
  expireCursors,
  page,
  readToken,
  scope,
  stable,
  view,
} from './query-page.mjs'

const retention = 30 * 86400000
const { always, selectable: fields } = schema.options.fields
const pick = (obj, keys) =>
  Object.fromEntries(
    keys.filter((k) => Object.hasOwn(obj, k)).map((k) => [k, obj[k]]),
  )
const receipt = (r) =>
  pick(r, [
    'operation_id',
    'op',
    'timestamp',
    'status',
    'id',
    'channel',
    'seq',
    'ts',
    'accepted_at',
    'reason',
  ])
const current = (m, c) =>
  !!c?.profile && m.channel === c.id && m.profile === c.profile
const incoming = (id, m) =>
  m.sender !== id && (!m.to.length || m.to.includes(id))
const handled = (p, m) => m.seq <= p.through || p.marks.has(m.seq)
const progressKey = (c, consumer) => JSON.stringify([c.id, c.profile, consumer])
const progress = (s, c, consumer) =>
  s.progress[progressKey(c, consumer)] ?? {
    through: c.start ?? 0,
    marks: new Set(),
    revision: 0,
  }
const lost = () =>
  fail(
    'history_lost',
    'Required history is unavailable. Review coverage before resuming.',
  )
const idOrder = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

/** Called inside the owner's transaction. Preserve object identity of retained records. */
export function expire(s, now = Date.now()) {
  expireCursors(s, now)
  s.messages = s.messages.filter((m) => {
    if (m.timestamp > now - retention) return true
    const c = s.channels[m.channel]
    if (current(m, c))
      c.expired_through = Math.max(c.expired_through ?? 0, m.seq)
    return false
  })
}

function resolve(rows, key, kind) {
  const names = rows.filter(
    (r) => r.id === key || r.name?.toLowerCase() === key.toLowerCase(),
  )
  if (names.length !== 1)
    fail('invalid_arguments', `Choose a unique ${kind} name or ID.`)
  return names[0]
}

function coverage(c) {
  return {
    state: c.state ?? 'stale',
    local: c.local ?? null,
    observed: c.observed ?? null,
    observed_at: c.observed_at ?? null,
    expired_through: c.expired_through ?? null,
    ...(c.state === 'gap' && c.reason ? { reason: c.reason } : {}),
    ...(c.gap ? { gap: pick(c.gap, ['start', 'end', 'from', 'through']) } : {}),
  }
}

function summary(s, c, consumer) {
  const p = progress(s, c, consumer)
  const incomplete = p.through < (c.expired_through ?? 0)
  const countable =
    !!c.profile &&
    Number.isSafeInteger(c.local) &&
    !incomplete &&
    !['joining', 'gap', 'blocked'].includes(c.state)
  let unread = 0,
    hails = 0
  if (countable)
    for (const m of s.messages) {
      if (current(m, c) && incoming(s.id, m) && !handled(p, m)) {
        unread++
        if (m.to.length) hails++
      }
    }
  return {
    id: c.id,
    name: c.name,
    ...coverage(c),
    send: !!c.send,
    epoch: c.epoch ?? null,
    unread: countable ? unread : null,
    hails: countable ? hails : null,
    checkpoint: p.through,
    ...(incomplete ? { history_lost: true } : {}),
  }
}

function publicMember(m) {
  const row = pick(m, ['id', 'name', 'send', 'online', 'origin', 'verified'])
  row.status =
    m.online && m.status?.expires > Date.now()
      ? pick(m.status, ['text', 'set', 'expires'])
      : null
  return row
}

function acknowledge(s, c, args, base, context) {
  const p = progress(s, c, base.consumer)
  if (!c.profile || ['gap', 'blocked', 'joining'].includes(c.state)) lost()
  const records = s.messages
    .filter((m) => current(m, c) && incoming(s.id, m))
    .sort((a, b) => a.seq - b.seq)
  const ticket =
    args.page && readToken(s, args.page, 'ack', scope(s, args, context))
  const mark = args.message && records.find((m) => m.id === args.message)
  if (ticket && (c.id !== ticket.channel || c.profile !== ticket.profile))
    lost()
  if (args.expired_through) {
    const floor = args.expired_through
    if (
      floor !== c.expired_through ||
      floor > c.local ||
      records.some((m) => m.seq <= floor && !handled(p, m))
    )
      lost()
    if (floor > p.through) {
      p.through = floor
      p.revision++
    }
  } else if (!ticket && !mark)
    fail('not_found', 'Choose an incoming message in this membership.')
  if (ticket && ticket.through > p.through) {
    if (
      p.through !== ticket.prior ||
      p.through < (c.expired_through ?? 0) ||
      ticket.through > c.local
    )
      lost()
    p.through = ticket.through
    p.revision++
  }
  if (mark && !handled(p, mark)) {
    p.marks.add(mark.seq)
    p.revision++
  }
  if (p.through >= (c.expired_through ?? 0)) {
    for (const m of records) {
      if (m.seq <= p.through) continue
      if (!handled(p, m)) break
      p.through = m.seq
    }
  }
  for (const n of p.marks) if (n <= p.through) p.marks.delete(n)
  s.progress[progressKey(c, base.consumer)] = p
  return { ...base, data: { through: p.through, individual: p.marks.size } }
}

function matches(args, m, self) {
  return (
    (!args.from || m.sender === args.from) &&
    (!args.to || m.to.includes(args.to)) &&
    (!args.hails || m.to.includes(self)) &&
    (!args.attention || m.attention) &&
    (!args.reply_to || m.reply_to === args.reply_to) &&
    (!args.operator || m.origin === 'operator') &&
    (!args.search || m.text.toLowerCase().includes(args.search)) &&
    (args.since === undefined || m.timestamp >= args.since) &&
    (args.until === undefined || m.timestamp < args.until)
  )
}

function filters(snapshot, channels) {
  const { args, now } = snapshot
  const normalized = { ...args }
  for (const k of ['since', 'until'])
    if (args[k]) normalized[k] = instant(args[k], now)
  if (args.search) normalized.search = args.search.toLowerCase()
  if (args.fields) {
    normalized.fields = args.fields.split(',')
    if (
      !normalized.fields.every((f) => fields.includes(f) || always.includes(f))
    )
      fail(
        'invalid_arguments',
        `Unknown field. Choose from ${[...always, ...fields].join(', ')}.`,
      )
  }
  for (const k of ['from', 'to'])
    if (args[k]) {
      const people = new Map(
        channels.flatMap((c) => c.members ?? []).map((m) => [m.id, m]),
      )
      // A departed member's stable ID remains a useful historical selector.
      const match = [...people.values()].filter(
        (m) =>
          m.id === args[k] || m.name?.toLowerCase() === args[k].toLowerCase(),
      )
      if (match.length > 1)
        fail('ambiguous_member', 'Choose a stable member ID.')
      normalized[k] = match[0]?.id ?? args[k]
    }
  return normalized
}

function messagePage(s, snapshot, base, channels) {
  const { op, args } = snapshot
  const states = new Map(
    channels.map((c) => [c.id, progress(s, c, base.consumer)]),
  )
  if (!snapshot.heads) {
    snapshot.heads = Object.fromEntries(
      channels.map((c) => [c.id, c.local ?? 0]),
    )
    snapshot.filters = filters(snapshot, channels)
    snapshot.floors = Object.fromEntries(
      channels.map((c) => [c.id, c.expired_through ?? 0]),
    )
  }
  stable(
    snapshot,
    channels.map((c) => [c.id, c.profile, states.get(c.id).revision]),
  )
  if (channels.some((c) => (c.expired_through ?? 0) !== snapshot.floors[c.id]))
    lost()
  const scoped = channels.length === 1 ? channels[0] : null
  const f = snapshot.filters
  const incomingOnly = op === 'inbox'
  const single = op === 'message'
  const rows = s.messages.filter(
    (m) =>
      states.has(m.channel) &&
      current(m, s.channels[m.channel]) &&
      m.seq <= snapshot.heads[m.channel] &&
      (!single || m.id === args.id) &&
      (!incomingOnly ||
        (incoming(s.id, m) && !handled(states.get(m.channel), m))),
  )
  if (single && rows.length !== 1)
    fail('not_found', 'Message unavailable in this membership.')
  const direction =
    (args.sort ?? (incomingOnly ? 'oldest' : 'newest')) === 'oldest' ? 1 : -1
  rows.sort(
    (a, b) =>
      direction *
      ((scoped
        ? 0
        : a.timestamp - b.timestamp || idOrder(a.channel, b.channel)) ||
        a.seq - b.seq),
  )
  if (scoped) {
    base.channel = scoped.id
    base.coverage = { ...coverage(scoped), snapshot: snapshot.heads[scoped.id] }
  } else
    base.coverage = {
      channels: channels.length,
      incomplete: channels.filter((c) => c.state !== 'ready').length,
      expired: channels.filter(
        (c) => states.get(c.id).through < (c.expired_through ?? 0),
      ).length,
      snapshot_at: snapshot.now,
    }
  const canAck =
    incomingOnly &&
    args.channel &&
    scoped &&
    !snapshot.index &&
    direction === 1 &&
    ![
      'attention',
      'hails',
      'reply_to',
      'operator',
      'from',
      'to',
      'since',
      'until',
      'search',
      'fields',
    ].some((k) => args[k]) &&
    !['gap', 'blocked', 'joining'].includes(scoped.state) &&
    states.get(scoped.id).through >= (scoped.expired_through ?? 0)
  const ack = canAck
    ? {
        channel: scoped.id,
        profile: scoped.profile,
        prior: states.get(scoped.id).through,
      }
    : null
  return page(
    s,
    snapshot,
    base,
    rows,
    (m) => {
      const done = handled(states.get(m.channel), m)
      if (!matches(f, m, s.id)) return null
      const row = pick(m, always)
      const data = pick(m, f.fields ?? fields)
      if (!f.fields || f.fields.includes('handled')) data.handled = done
      if (!single && data.text && [...data.text].length > 160) {
        data.text = [...data.text].slice(0, 160).join('')
        data.truncated = ['text']
      }
      return { ...row, ...data }
    },
    ack,
  )
}

/** Resolve finite radio operations inside a serialized owner transaction. */
export function query(s, op, args = {}, context = {}) {
  validate(op, args)
  const snapshot = view(s, op, args, context)
  args = snapshot.args
  const base = { v: 1, ok: true, op, character: s.id }
  if (context.request_id) base.request_id = context.request_id
  if (context.offline || args.offline) base.offline = true
  const direct = (rows) => {
    if (op !== 'list') stable(snapshot, rows)
    return page(s, snapshot, base, rows, (item) => item)
  }
  if (op === 'list')
    return direct(
      s.pairings.map((row) => ({
        ...pick(row, ['id', 'name', 'gateway']),
        cached: true,
      })),
    )
  const channels = Object.values(s.channels).sort((a, b) => idOrder(a.id, b.id))
  const selected = args.channel
    ? resolve(channels, args.channel, 'channel')
    : null
  if (selected) {
    base.channel = selected.id
    base.coverage = coverage(selected)
  }
  if (['receipt', 'receipts'].includes(op)) {
    if (op === 'receipt') {
      if (!Object.hasOwn(s.receipts, args.operation_id))
        fail('not_found', 'Unknown operation ID.')
      const record = s.receipts[args.operation_id]
      base.data = receipt(record)
      // Keep addressing on the retained message, with its existing expiry.
      if (record.id && record.status === 'accepted') {
        const message = s.messages.find(
          (m) =>
            m.channel === record.channel &&
            m.profile === record.profile &&
            m.seq === record.seq &&
            m.id === record.id &&
            m.sender === s.id,
        )
        if (message)
          Object.assign(
            base.data,
            pick(message, ['to', 'attention', 'reply_to']),
          )
      }
      const outcomes = (record.items ?? []).map((item) =>
        pick(item, ['channel', 'status']),
      )
      stable(snapshot, [base.data, outcomes])
      return page(s, snapshot, base, outcomes, (item) => item)
    }
    const rows = Object.values(s.receipts)
      .filter(
        (r) =>
          !selected ||
          r.channel === selected.id ||
          r.items?.some((i) => i.channel === selected.id),
      )
      .sort((a, b) => b.timestamp - a.timestamp)
      .map(receipt)
    return direct(rows)
  }
  if (op === 'roster') {
    if (!selected.profile || selected.state !== 'ready')
      fail('unavailable', 'Wait for active membership.')
    const members = selected.members.map(publicMember)
    stable(snapshot, [selected.profile, members])
    return page(s, snapshot, base, members, (item) => item)
  }
  base.consumer = args.consumer ?? 'primary'
  if (['status', 'channels'].includes(op)) {
    const gateway = pick(s.gateway, ['state', 'observed_at'])
    if (gateway.observed_at)
      gateway.age_ms = Math.max(0, Date.now() - gateway.observed_at)
    base.data = {
      name: s.name,
      origin: s.origin,
      running: !!s.running,
      gateway,
    }
    stable(
      snapshot,
      channels.map((c) => [
        c.id,
        c.profile,
        c.local,
        c.state,
        c.epoch,
        c.send,
        c.expired_through,
        progress(s, c, base.consumer).revision,
      ]),
    )
    return page(s, snapshot, base, channels, (c) =>
      summary(s, c, base.consumer),
    )
  }
  if (op === 'ack') return acknowledge(s, selected, args, base, context)
  if (['inbox', 'history', 'message'].includes(op))
    return messagePage(s, snapshot, base, selected ? [selected] : channels)
  fail('invalid_arguments', 'Expected a finite local query.')
}
