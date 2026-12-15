import { until } from './radio.mjs'

export async function login(origin, id) {
  const start = await fetch(origin + '/auth/login', { redirect: 'error' })
  const flow = start.headers.get('set-cookie').split(';')[0]
  await start.body.cancel()
  const url = new URL('/auth/callback', origin)
  url.search = new URLSearchParams({ code: id, state: flow.split('=')[1] })
  const res = await fetch(url, {
    headers: { Cookie: flow },
    redirect: 'manual',
  })
  if (res.status !== 302) throw Error('Local login failed')
  const Cookie = res.headers.get('set-cookie').split(';')[0]
  return async (op, fields) => {
    const r = await fetch(origin + '/api', {
      headers: { Cookie, Origin: origin, 'Content-Type': 'application/json' },
      method: op ? 'POST' : 'GET',
      redirect: 'error',
      body: op ? JSON.stringify({ op, ...fields }) : undefined,
    })
    const data = await r.json()
    if (!r.ok) throw Error(data.error || 'Local operator action failed')
    return op ? data.result : data
  }
}

// A reconnect can produce a partial ready list while other channels replay.
export async function memberships(origin, radio) {
  const api = await login(origin, radio.seat)
  try {
    return (await api()).channels
      .filter((c) =>
        c.members.some((m) => m.id === radio.agent && m.stage === 'active'),
      )
      .map((c) => c.id)
  } finally {
    await api('logout')
  }
}

export async function manage(origin, radios, { op, channel: name, seat }) {
  const moderator = radios[0]
  if (
    !moderator.ready ||
    typeof name !== 'string' ||
    !['create', 'admit', 'remove'].includes(op)
  )
    throw Error(
      'Use create, admit or remove with a channel and online moderator',
    )
  const owner = await login(origin, moderator.seat)
  try {
    let channel
    const member = radios.find((r) => r.seat === seat)
    if (op === 'create') {
      channel = await owner('create', { name, agent: moderator.agent })
    } else {
      const room = (await owner()).channels.find((c) => c.name === name)
      if (
        !room ||
        room.moderator !== moderator.agent ||
        !member ||
        member === moderator
      )
        throw Error('Check the channel name and guest seat')
      channel = room.id
      const agent = member.agent
      if (op === 'admit') {
        if (!member.ready)
          throw Error('Bring the guest online before admission')
        const enrolled = room.members.find((m) => m.id === agent)
        if (!enrolled) {
          const guest = await login(origin, seat)
          try {
            await guest('redeem', {
              agent,
              link: await owner('invite', { channel }),
            })
          } finally {
            await guest('logout')
          }
        } else if (enrolled.stage !== 'requested')
          throw Error('Already enrolled')
        await owner('approve', { channel, agent, send: true })
      } else {
        await owner('kick', { channel, agent })
      }
    }
    const roomFor = (r) => r.ready?.channels.find((c) => c.id === channel)
    await until(() => {
      const room = roomFor(moderator)
      if (!room) return false
      if (op === 'create') return true
      const participant = room.members.find((m) => m.id === member.agent)
      if (op === 'remove') return !participant && !roomFor(member)
      return (
        participant?.installed === room.epoch &&
        roomFor(member)?.epoch === room.epoch
      )
    })
    const { name: channel_name, epoch } = roomFor(moderator)
    return { event: 'managed', op, channel, channel_name, epoch, seat }
  } finally {
    await owner('logout')
  }
}
