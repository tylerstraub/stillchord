import { createHmac } from 'node:crypto'
import { choose, fail } from './store.mjs'
import { decode } from './json.mjs'

// Resume is a read position, independent of any inbox consumer's progress.
export function subscribe(s, bus, args, deliver) {
  const mac = (data) =>
    createHmac('sha256', s.eventKey).update(data).digest('base64url')
  const positions = {}
  const visible = () => Object.values(s.channels).filter((c) => c.profile)
  if (args.resume) {
    const [encoded, sig, ...extra] = args.resume.split('.')
    if (extra.length || mac(encoded) !== sig)
      fail('invalid_cursor', 'Invalid event handle')
    const prior = decode(Buffer.from(encoded, 'base64url'))
    args = prior.args
    Object.assign(positions, prior.positions)
  } else {
    if (args.channel)
      args = { ...args, channel: choose(visible(), args.channel).id }
    if (args.from) {
      const people = visible()
        .filter((c) => !args.channel || c.id === args.channel)
        .flatMap((c) => c.members || [])
      args = {
        ...args,
        from: choose(
          [...new Map(people.map((m) => [m.id, m])).values()],
          args.from,
        ).id,
      }
    }
  }
  const token = () => {
    const text = Buffer.from(JSON.stringify({ positions, args })).toString(
      'base64url',
    )
    if (text.length > 8100)
      fail('invalid_arguments', 'Scope this subscription to one channel')
    return text + '.' + mac(text)
  }
  function emit(event) {
    deliver({
      v: 1,
      character: s.id,
      observed_at: Date.now(),
      ...event,
      resume: token(),
    })
  }
  const channels = visible().filter(
    (c) => !args.channel || c.id === args.channel,
  )
  for (const [id, [profile, seq]] of Object.entries(positions)) {
    const c = channels.find((c) => c.id === id)
    if (
      !c ||
      profile !== c.profile ||
      seq > c.local ||
      seq < (c.expired_through ?? 0)
    )
      fail(
        'history_lost',
        'Subscription coverage changed. Reconcile the inbox.',
      )
  }
  const replay = []
  for (const c of channels) {
    const last = positions[c.id]?.[1]
    if (last !== undefined) {
      for (const m of s.messages)
        if (m.channel === c.id && m.profile === c.profile && m.seq > last)
          replay.push(m)
    } else positions[c.id] = [c.profile, c.local ?? 0]
  }
  emit({
    type: 'snapshot',
    gateway: s.gateway.state,
    channels: channels.length,
  })
  const dispatch = (e) => {
    if (e.channel && args.channel && args.channel !== e.channel) return
    if (e.type === 'health' && e.state === 'revoked')
      delete positions[e.channel]
    if (e.type === 'message') {
      const {
        id,
        channel,
        seq,
        sender,
        origin,
        to,
        attention,
        timestamp,
        replayed,
      } = e
      const c = s.channels[channel]
      if (!c || e.profile !== c.profile) return
      if (positions[channel]?.[0] !== c.profile) {
        positions[channel] = [c.profile, c.start ?? 0]
        emit({ type: 'gap', channel, reason: 'membership_changed' })
      }
      if (seq <= positions[channel][1]) return
      positions[channel][1] = seq
      if (
        sender === s.id ||
        (to.length && !to.includes(s.id)) ||
        (args.hails && !to.length) ||
        (args.from && args.from !== sender) ||
        (args.operator && origin !== 'operator') ||
        (args.attention && !attention)
      )
        return
      emit({
        type: 'message',
        event_id: channel + '.' + seq,
        channel,
        seq,
        id,
        sender,
        origin,
        to,
        attention,
        timestamp,
        replayed: !!replayed,
      })
    } else if (['receipt', 'health', 'gap', 'closed'].includes(e.type)) {
      const {
        type,
        channel,
        status,
        operation_id,
        seq,
        reason,
        state,
        local,
        observed,
        fatal,
      } = e
      emit({
        type,
        channel,
        status,
        operation_id,
        seq,
        reason,
        state,
        local,
        observed,
        fatal,
      })
    }
  }
  for (const msg of replay)
    dispatch({ ...msg, type: 'message', replayed: true })
  const handler = (e) => {
    try {
      dispatch(e)
    } catch {
      bus.off('event', handler)
    }
  }
  bus.on('event', handler)
  return () => bus.off('event', handler)
}
