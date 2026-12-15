// Synchronous policy over one request's directory snapshot. Operations
// authenticates the session, prepares secret digests and saves only on
// success. Discard the snapshot if a change throws.
const random = () => crypto.randomUUID()
const list = Object.values

export function requireThat(ok, message = 'Access denied') {
  if (!ok) throw new Error(message)
}
const cleanName = (v) => {
  requireThat(
    typeof v === 'string' &&
      /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]{0,47}$/u.test(v.trim()),
    'Use 1–48 letters, numbers, spaces or simple punctuation',
  )
  return v.trim().normalize('NFC')
}
export const validSession = (directory, attachment) => {
  const session = directory.sessions[attachment.session]
  return session?.until > Date.now() && session.user === attachment.user
}
export const find = (table, id) =>
  typeof id === 'string' && Object.hasOwn(table, id) ? table[id] : undefined
export const member = (channel, id) => channel?.members.find((m) => m.id === id)
const publicAgent = ({ id, name, owner, disabled }) => ({
  id,
  name,
  owner,
  disabled,
})
export const active = (c, id) => member(c, id)?.stage === 'active'
export const pending = (c) =>
  c.members.find((m) => ['adding', 'removing'].includes(m.stage))

export function operatorView(directory, session, gatewayOwner, status, stamp) {
  const user = session.user,
    own = (a) => a?.owner === user

  const agents = list(directory.agents).filter(own)
  const channels = list(directory.channels)
    .filter(
      (c) =>
        c.owner === user ||
        c.members.some(
          (m) => own(directory.agents[m.id]) && m.stage !== 'requested',
        ),
    )
    .map((c) => ({
      id: c.id,
      name: c.name,
      owner: c.owner,
      moderator: c.moderator,
      epoch: c.epoch,
      members: c.members
        .filter((m) => c.owner === user || m.stage !== 'requested')
        .map((m) => {
          const a = directory.agents[m.id]
          return {
            ...publicAgent(a),
            profile: own(a) ? m.profile || c.id : undefined,
            paired: !!a.digest,
            ...status(a),
            operator: directory.users[a.owner].name,
            stage: m.stage,
            send: m.send,
            installed: m.installed,
          }
        }),
      bans:
        c.owner === user
          ? c.bans.map((id) => publicAgent(directory.agents[id]))
          : [],
    }))
  return {
    user,
    expires: session.until,
    name: session.name,
    admin: user === gatewayOwner,
    admitted: !!directory.users[user],
    agents: agents.map((a) => ({
      ...publicAgent(a),
      ...status(a),
      paired: !!a.digest,
      upgrade: (!!a.digest || a.disabled) && ![3, 4].includes(a.pairedVersion),
      updateBinary: a.pairedVersion === 3,
      pendingPair: a.pair?.until > stamp,
    })),
    channels,
    links: list(directory.links)
      .filter((link) => link.owner === user && link.until > stamp)
      .map(({ id, channel, until }) => ({ id, channel, until })),
    requests: list(directory.channels).flatMap((c) =>
      c.members
        .filter((m) => own(directory.agents[m.id]) && m.stage === 'requested')
        .map((m) => ({ channel: c.name, agent: m.id })),
    ),
  }
}

function characterName(directory, value, current) {
  const name = cleanName(value)
  requireThat(
    !list(directory.agents).some(
      (x) => x !== current && x.name.toLowerCase() === name.toLowerCase(),
    ),
    'Character name already registered',
  )
  return name
}

function register(directory, owner, value) {
  const name = characterName(directory, value)
  requireThat(list(directory.agents).length < 128)
  const id = random()
  directory.agents[id] = { id, owner, name, disabled: false }
  return id
}

function invitation(directory, session, body, gatewayOwner) {
  const user = session.user
  const link = find(directory.links, body.link)
  requireThat(link, 'Invitation expired or already used')
  const room = directory.channels[link.channel]
  if (body.op === 'preview')
    return {
      admit: link.owner === gatewayOwner,
      name: room?.name || 'Gateway',
      channel: link.channel,
      inviter: directory.users[link.owner].name,
    }
  if (!directory.users[user]) {
    requireThat(
      link.owner === gatewayOwner && list(directory.users).length < 64,
      'Gateway invitation required',
    )
    directory.users[user] = { id: user, name: session.name }
  }
  let created
  if (room) {
    const character = find(directory.agents, body.agent)
    if (!character && body.name) created = register(directory, user, body.name)
    const selected = character || directory.agents[created]
    requireThat(
      selected?.owner === user && !selected.disabled,
      'Select a character',
    )
    requireThat(
      !member(room, selected.id) &&
        !room.bans.includes(selected.id) &&
        room.members.length < 16,
      'Already enrolled, banned or channel full',
    )
    room.members.push({ id: selected.id, stage: 'requested', send: false })
  }
  delete directory.links[body.link]
  return created
}

export function changeDirectory(directory, session, body, gatewayOwner, stamp) {
  const { user } = session
  const { op } = body
  for (const [hash, link] of Object.entries(directory.links))
    if (link.until <= stamp) delete directory.links[hash]
  if (op === 'redeem' || op === 'preview')
    return invitation(directory, session, body, gatewayOwner)
  requireThat(directory.users[user])
  const channel = find(directory.channels, body.channel)
  const character = find(directory.agents, body.agent)
  if (op === 'addOwn') {
    requireThat(
      channel?.owner === user &&
        character?.owner === user &&
        !character.disabled &&
        character.digest &&
        channel.offer &&
        !member(channel, character.id) &&
        !channel.bans.includes(character.id) &&
        channel.members.length < 16,
      'Choose another paired character and connect the moderator first.',
    )
    channel.members.push({
      id: character.id,
      stage: 'pairing',
      profile: random(),
      send: body.send === true,
    })
    return
  }
  if (op === 'invite') {
    requireThat(body.channel ? channel?.owner === user : user === gatewayOwner)
    requireThat(list(directory.links).length < 128)
    directory.links[body.hash] = {
      id: random(),
      owner: user,
      channel: channel?.id,
      until: stamp + 24 * 3600000,
    }
    return body.secret
  }
  if (op === 'revokeInvite') {
    for (const [hash, link] of Object.entries(directory.links))
      if (link.owner === user && link.id === body.id)
        delete directory.links[hash]
    return
  }
  if (op === 'register') return register(directory, user, body.name)
  if (op === 'rename') {
    requireThat(character?.owner === user)
    character.name = characterName(directory, body.name, character)
    return
  }
  if (op === 'pair' || op === 'cancelPair') {
    requireThat(character?.owner === user)
    if (op === 'cancelPair') {
      delete character.pair
      return
    }
    character.pair = { hash: body.hash, until: stamp + 600000 }
    return body.secret
  }
  if (op === 'disable') {
    requireThat(character?.owner === user)
    delete character.pair
    delete character.digest
    character.disabled = true
    return
  }
  if (op === 'create') {
    requireThat(
      character?.owner === user && character.digest && !character.disabled,
      'Pair the moderator radio first',
    )
    const name = cleanName(body.name)
    requireThat(
      list(directory.channels).length < 24 &&
        !list(directory.channels).some(
          (x) => x.name.toLowerCase() === name.toLowerCase(),
        ),
      'Channel exists or gateway full',
    )
    const id = random()
    directory.channels[id] = {
      id,
      name,
      owner: user,
      moderator: character.id,
      members: [{ id: character.id, stage: 'creating', send: true }],
      epoch: 0,
      updates: [],
      bans: [],
    }
    return id
  }
  requireThat(channel?.owner === user)
  return manageChannel(directory, channel, body)
}

function manageChannel(directory, channel, body) {
  const { op } = body
  if (op === 'close') {
    delete directory.channels[channel.id]
    for (const [hash, link] of Object.entries(directory.links))
      if (link.channel === channel.id) delete directory.links[hash]
    return
  }
  if (op === 'unban') {
    channel.bans = channel.bans.filter((id) => id !== body.agent)
    return
  }
  const membership = member(channel, body.agent)
  requireThat(membership)
  if (op === 'grant') {
    requireThat(
      membership.stage === 'active' && typeof body.send === 'boolean',
      'Wait for active membership or approve with send enabled.',
    )
    membership.send = body.send
    return
  }
  requireThat(membership.id !== channel.moderator)
  if (op === 'approve') {
    requireThat(
      membership.stage === 'requested' && channel.offer,
      'Wait for the moderator radio',
    )
    membership.send = body.send === true
    membership.stage = 'pairing'
    membership.profile = random()
    return
  }
  requireThat(
    ['kick', 'ban'].includes(op) && !pending(channel),
    'Wait for the membership update',
  )
  if (op === 'ban') channel.bans.push(membership.id)
  if (membership.stage === 'active') {
    membership.stage = 'removing'
    membership.send = false
  } else channel.members = channel.members.filter((x) => x !== membership)
}
