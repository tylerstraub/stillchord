import { choose, hash, random, fail } from './store.mjs'

function ready(c) {
  if (c.state !== 'ready') fail('unavailable', 'Check channel synchronization')
  if (!c.send) fail('permission_denied', 'Transmit permission required')
}
export async function publish(ctx, network, op, args) {
  const s = ctx.state()
  const { operation_id = random(16), ...draft } = args
  if (Object.hasOwn(Object.prototype, operation_id))
    fail('invalid_arguments', 'Reserved operation identifier')
  const fingerprint = hash(
    JSON.stringify([
      op,
      Object.entries(draft).sort(([a], [b]) => a.localeCompare(b)),
    ]),
  )
  const receipt = s.receipts[operation_id]
  if (receipt) {
    if (receipt.fingerprint !== fingerprint)
      fail(
        'invalid_arguments',
        'Operation ID already used for different intent',
      )
    return operation_id
  }
  const channels = Object.values(s.channels)
  const batch = op === 'status.set' || op === 'status.clear'
  const targets = args.all ? channels : [choose(channels, args.channel)]
  if (!targets.length) fail('unavailable', 'No memberships')
  const c = targets[0]
  const record = {
    operation_id,
    fingerprint,
    op,
    status: 'pending',
    timestamp: Date.now(),
  }
  if (!args.all) record.channel = c.id
  if (batch) {
    record.items = targets.map(({ id }) => ({ channel: id, status: 'pending' }))
    ctx.commit(() => {
      s.receipts[operation_id] = record
    })
    for (const [index, target] of targets.entries()) {
      let result
      try {
        ready(target)
        await network.presence(
          target.id,
          args.text ?? null,
          (args.ttl ?? 1800) * 1000,
        )
        result = 'accepted'
      } catch (e) {
        result =
          e.code === 'permission_denied'
            ? 'denied'
            : e.code === 'unavailable'
              ? 'unavailable'
              : 'unknown'
      }
      ctx.commit(() => {
        record.items[index].status = result
      })
    }
    ctx.commit(() => {
      record.status = record.items.every((m) => m.status === 'accepted')
        ? 'accepted'
        : 'partial'
    })
    return operation_id
  }
  ready(c)
  let to = (args.to || []).map((name) => choose(c.members, name).id)
  if (op === 'reply') {
    const parent = s.messages.find(
      (m) => m.channel === c.id && m.profile === c.profile && m.id === args.id,
    )
    if (!parent) fail('not_found', 'Parent message unavailable')
    if (!args.broadcast && !to.length && parent.to.length) {
      if (parent.sender !== s.id && !parent.to.includes(s.id))
        fail('invalid_arguments', 'Specify an explicit audience')
      to = [...new Set([parent.sender, ...parent.to])].filter(
        (id) => id !== s.id,
      )
      if (!to.length || to.some((id) => !c.members.some((m) => m.id === id)))
        fail('unavailable', 'Original audience no longer available')
    }
  }
  if (new Set(to).size !== to.length || to.includes(s.id))
    fail('invalid_arguments', 'Specify unique recipients other than yourself')
  const message = {
    id: random(16),
    channel: c.id,
    origin: 'character',
    sender: s.id,
    to,
    attention: !!args.attention,
    reply_to: args.id ?? null,
    text: args.text,
  }
  Object.assign(record, { id: message.id, profile: c.profile })
  ctx.commit(() => {
    s.receipts[operation_id] = record
  })
  try {
    await network.send(c.id, message, operation_id)
  } catch (e) {
    if (record.status === 'pending')
      ctx.commit(() => {
        record.status = [
          'invalid_arguments',
          'permission_denied',
          'busy',
          'unavailable',
        ].includes(e.code)
          ? 'refused'
          : 'unknown'
      })
    if (e.code === 'storage') throw e
  }
  return operation_id
}
