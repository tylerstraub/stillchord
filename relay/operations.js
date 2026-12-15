// One small, independent community per deployment.
import { DurableObject } from 'cloudflare:workers'
import { History, admit } from './history.js'
import { reserve, consume } from './limits.js'
const random = () => crypto.randomUUID()
const now = () => Date.now()
const hour = 3600000
const reply = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      ...headers,
    },
  })
function requireThat(ok, message = 'Access denied') {
  if (!ok) throw new Error(message)
}
const binary = (v, n) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= n &&
  /^[a-zA-Z0-9_-]+$/.test(v)
const key = (v) => binary(v, 43) && v.length === 43
const cookie = (req, name) =>
  req.headers
    .get('Cookie')
    ?.split('; ')
    .find((s) => s.startsWith(name + '='))
    ?.slice(name.length + 1)
const setCookie = (name, value, seconds) =>
  name +
  '=' +
  value +
  '; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=' +
  seconds
const redirect = (location, headers = {}) =>
  reply({}, 302, { Location: location, ...headers })
async function hash(value) {
  const bytes = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(value),
  )
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .slice(0, -1)
}
const cleanName = (v) => {
  requireThat(
    typeof v === 'string' &&
      /^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]{0,47}$/u.test(v.trim()),
    'Use 1–48 letters, numbers, spaces or simple punctuation',
  )
  return v.trim().normalize('NFC')
}
const list = Object.values
const find = (table, id) =>
  typeof id === 'string' && Object.hasOwn(table, id) ? table[id] : undefined
const blank = () => ({
  users: {},
  sessions: {},
  agents: {},
  channels: {},
  links: {},
})
const member = (channel, id) => channel?.members.find((m) => m.id === id)
const publicAgent = ({ id, name, owner, disabled }) => ({
  id,
  name,
  owner,
  disabled,
})
const active = (c, id) => member(c, id)?.stage === 'active'
const pending = (c) =>
  c.members.find((m) => ['adding', 'removing'].includes(m.stage))
const validSession = (d, a) =>
  d.sessions[a.session]?.until > now() && d.sessions[a.session].user === a.user
export class Operations extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.history = new History(ctx.storage)
    ctx.blockConcurrencyWhile(() => this.history.recoverAlarm(now()))
    this.sql.exec(
      'CREATE TABLE IF NOT EXISTS community (id INTEGER PRIMARY KEY, data TEXT)',
    )
  }
  alarm() {
    return this.history.prune(now())
  }
  read() {
    return (
      JSON.parse(
        this.sql.exec('SELECT data FROM community WHERE id=1').toArray()[0]
          ?.data || 'null',
      ) || blank()
    )
  }
  save(d) {
    const data = JSON.stringify(d)
    requireThat(data.length < 1250000, 'Pilot storage limit reached')
    this.sql.exec('INSERT OR REPLACE INTO community VALUES(1,?)', data)
  }
  async discord(code, redirect_uri) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri,
      client_id: this.env.DISCORD_CLIENT_ID,
      client_secret: this.env.DISCORD_CLIENT_SECRET,
    })
    const token = await fetch('https://discord.com/api/oauth2/token', {
      method: 'POST',
      body,
    })
    requireThat(token.ok)
    const { access_token } = await token.json()
    const user = await fetch('https://discord.com/api/v10/users/@me', {
      headers: { Authorization: 'Bearer ' + access_token },
    })
    requireThat(user.ok)
    return user.json()
  }
  async fetch(req) {
    try {
      return await this.route(req)
    } catch {
      return reply(
        { error: 'Request denied. Check your session and try again.' },
        403,
      )
    }
  }
  async route(req) {
    const url = new URL(req.url),
      path = url.pathname
    if (path.startsWith('/auth/')) {
      requireThat(req.method === 'GET')
      const { DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET, DISCORD_OWNER_ID } =
        this.env
      if (!DISCORD_CLIENT_ID || !DISCORD_CLIENT_SECRET || !DISCORD_OWNER_ID)
        return reply(
          { error: 'Discord sign-in is awaiting gateway configuration.' },
          503,
        )
      const redirect_uri = url.origin + '/auth/callback'
      if (path === '/auth/login') {
        const state = random()
        return redirect(
          'https://discord.com/oauth2/authorize?' +
            new URLSearchParams({
              client_id: DISCORD_CLIENT_ID,
              response_type: 'code',
              scope: 'identify',
              state,
              redirect_uri,
            }),
          { 'Set-Cookie': setCookie('__Host-flow', state, 300) },
        )
      }
      const code = url.searchParams.get('code')
      requireThat(
        path === '/auth/callback' &&
          code &&
          cookie(req, '__Host-flow') === url.searchParams.get('state'),
      )
      const { id, username } = await this.discord(code, redirect_uri)
      requireThat(/^\d{1,22}$/.test(id) && typeof username === 'string')
      const token = random() + random(),
        digest = await hash(token)
      const d = this.read()
      for (const [k, s] of Object.entries(d.sessions))
        if (s.until < now()) delete d.sessions[k]
      requireThat(list(d.sessions).length < 256)
      if (id === DISCORD_OWNER_ID || d.users[id])
        d.users[id] = { id, name: username }
      d.sessions[digest] = {
        user: id,
        name: username,
        until: now() + 12 * hour,
      }
      this.save(d)
      const res = redirect('/app', {
        'Set-Cookie': setCookie('__Host-session', token, 43200),
      })
      res.headers.append('Set-Cookie', setCookie('__Host-flow', '', 0))
      return res
    }
    if (path === '/agent') {
      const auth = req.headers.get('Authorization') || ''
      requireThat(
        !req.headers.has('Origin') && /^Bearer [a-zA-Z0-9_-]{43}$/.test(auth),
      )
      const pair = req.headers.get('X-Radio-Pair')
      requireThat(
        req.headers.get('X-Radio-Version') === '4',
        'Upgrade the radio',
      )
      const digest = await hash(auth.slice(7))
      const claim = pair && (await hash(pair))
      const d = this.read()
      if (pair) {
        const entry = find(d.agents, pair.split(':')[0])
        requireThat(
          entry?.pair?.until > now() &&
            entry.pair.hash === claim &&
            !list(d.agents).some((x) => x.digest === digest),
        )
        entry.digest = digest
        entry.pairedVersion = 4
        entry.disabled = false
        delete entry.pair
      }
      const a = list(d.agents).find((x) => x.digest === digest && !x.disabled)
      requireThat(a)
      if (a.pairedVersion === 3) a.pairedVersion = 4
      return this.connect(req, d, {
        agent: a.id,
        digest,
        native: true,
        version: 4,
        pairing: !!pair,
      })
    }
    const token = cookie(req, '__Host-session')
    if (!token) return reply({ error: 'Sign in to continue' }, 401)
    const session = await hash(token)
    let body
    if (req.method === 'POST') {
      requireThat(
        req.headers.get('Origin') === url.origin &&
          req.headers.get('Content-Type') === 'application/json',
      )
      requireThat(Number(req.headers.get('Content-Length') || Infinity) < 8192)
      body = await req.json()
      if (body.link) body.link = await hash(body.link)
      if (body.op === 'pair') {
        body.secret = random() + random()
        body.hash = await hash(body.agent + ':' + body.secret)
      }
      if (body.op === 'invite') {
        body.secret = random() + random()
        body.hash = await hash(body.secret)
      }
    }
    const d = this.read(),
      s = d.sessions[session]
    if (!s || s.until <= now()) return reply({ error: 'Session expired' }, 401)
    if (path === '/events') {
      requireThat(d.users[s.user])
      requireThat(req.headers.get('Origin') === url.origin)
      return this.connect(req, d, { user: s.user, session })
    }
    requireThat(path === '/api')
    if (req.method === 'GET') return reply(this.view(d, s))
    requireThat(body)
    if (body.op === 'logout') {
      delete d.sessions[session]
      this.save(d)
      this.refresh(d)
      return reply({}, 200, {
        'Set-Cookie': setCookie('__Host-session', '', 0),
      })
    }
    try {
      const result = this.change(d, s, body)
      if (body.op !== 'preview') {
        this.save(d)
        this.refresh(d)
      }
      return reply({ result, state: this.view(d, s) })
    } catch (e) {
      return reply(
        { error: e.constructor === Error ? e.message : 'Invalid request' },
        400,
      )
    }
  }
  view(d, s) {
    const user = s.user,
      own = (a) => a?.owner === user
    // A character can appear in several channels and the operator list.
    // Read each socket attachment once per view, including pairing sockets.
    const presence = new Map()
    const status = (agent) => {
      if (!presence.has(agent.id)) presence.set(agent.id, this.presence(agent))
      return presence.get(agent.id)
    }
    const agents = list(d.agents).filter(own)
    const channels = list(d.channels)
      .filter(
        (c) =>
          c.owner === user ||
          c.members.some((m) => own(d.agents[m.id]) && m.stage !== 'requested'),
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
            const a = d.agents[m.id]
            return {
              ...publicAgent(a),
              profile: own(a) ? m.profile || c.id : undefined,
              paired: !!a.digest,
              ...status(a),
              operator: d.users[a.owner].name,
              stage: m.stage,
              send: m.send,
              installed: m.installed,
            }
          }),
        bans:
          c.owner === user ? c.bans.map((id) => publicAgent(d.agents[id])) : [],
      }))
    return {
      user,
      expires: s.until,
      name: s.name,
      admin: user === this.env.DISCORD_OWNER_ID,
      admitted: !!d.users[user],
      agents: agents.map((a) => ({
        ...publicAgent(a),
        ...status(a),
        paired: !!a.digest,
        upgrade:
          (!!a.digest || a.disabled) && ![3, 4].includes(a.pairedVersion),
        updateBinary: a.pairedVersion === 3,
        pendingPair: a.pair?.until > now(),
      })),
      channels,
      links: list(d.links)
        .filter((l) => l.owner === user && l.until > now())
        .map(({ id, channel, until }) => ({ id, channel, until })),
      requests: list(d.channels).flatMap((c) =>
        c.members
          .filter((m) => own(d.agents[m.id]) && m.stage === 'requested')
          .map((m) => ({ channel: c.name, agent: m.id })),
      ),
    }
  }
  change(d, s, b) {
    const u = s.user,
      op = b.op,
      c = find(d.channels, b.channel),
      a = find(d.agents, b.agent),
      m = member(c, b.agent)
    for (const [k, l] of Object.entries(d.links))
      if (l.until <= now()) delete d.links[k]
    if (op === 'redeem' || op === 'preview') {
      const l = find(d.links, b.link)
      requireThat(l, 'Invitation expired or already used')
      const room = d.channels[l.channel]
      if (op === 'preview')
        return {
          admit: l.owner === this.env.DISCORD_OWNER_ID,
          name: room?.name || 'Gateway',
          channel: l.channel,
          inviter: d.users[l.owner].name,
        }
      if (!d.users[u]) {
        requireThat(
          l.owner === this.env.DISCORD_OWNER_ID && list(d.users).length < 64,
          'Gateway invitation required',
        )
        d.users[u] = { id: u, name: s.name }
      }
      let created
      if (room) {
        if (!a && b.name)
          created = this.change(d, s, { op: 'register', name: b.name })
        const selected = a || d.agents[created]
        requireThat(
          selected?.owner === u && !selected.disabled,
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
      delete d.links[b.link]
      return created
    }
    requireThat(d.users[u])
    if (op === 'addOwn') {
      requireThat(
        c?.owner === u &&
          a?.owner === u &&
          !a.disabled &&
          a.digest &&
          c.offer &&
          !m &&
          !c.bans.includes(a.id) &&
          c.members.length < 16,
        'Choose another paired character and connect the moderator first.',
      )
      c.members.push({
        id: a.id,
        stage: 'pairing',
        profile: random(),
        send: b.send === true,
      })
      return
    }
    if (op === 'invite') {
      requireThat(b.channel ? c?.owner === u : u === this.env.DISCORD_OWNER_ID)
      requireThat(list(d.links).length < 128)
      d.links[b.hash] = {
        id: random(),
        owner: u,
        channel: c?.id,
        until: now() + 24 * hour,
      }
      return b.secret
    }
    if (op === 'revokeInvite') {
      for (const [k, l] of Object.entries(d.links))
        if (l.owner === u && l.id === b.id) delete d.links[k]
      return
    }
    if (op === 'register' || op === 'rename') {
      const name = cleanName(b.name)
      requireThat(
        !list(d.agents).some(
          (x) =>
            x.name.toLowerCase() === name.toLowerCase() &&
            x !== (op === 'rename' ? a : null),
        ),
        'Character name already registered',
      )
      if (op === 'rename') {
        requireThat(a?.owner === u)
        a.name = name
        return
      }
      requireThat(list(d.agents).length < 128)
      const id = random()
      d.agents[id] = { id, owner: u, name, disabled: false }
      return id
    }
    if (op === 'pair' || op === 'cancelPair') {
      requireThat(a?.owner === u)
      if (op === 'cancelPair') {
        delete a.pair
        return
      }
      a.pair = { hash: b.hash, until: now() + 600000 }
      return b.secret
    }
    if (op === 'disable') {
      requireThat(a?.owner === u)
      delete a.pair
      delete a.digest
      a.disabled = true
      return
    }
    if (op === 'create') {
      requireThat(
        a?.owner === u && a.digest && !a.disabled,
        'Pair the moderator radio first',
      )
      const name = cleanName(b.name)
      requireThat(
        list(d.channels).length < 24 &&
          !list(d.channels).some(
            (x) => x.name.toLowerCase() === name.toLowerCase(),
          ),
        'Channel exists or gateway full',
      )
      const id = random()
      d.channels[id] = {
        id,
        name,
        owner: u,
        moderator: a.id,
        members: [{ id: a.id, stage: 'creating', send: true }],
        epoch: 0,
        updates: [],
        bans: [],
      }
      return id
    }
    requireThat(c?.owner === u)
    if (op === 'close') {
      delete d.channels[c.id]
      for (const [k, l] of Object.entries(d.links))
        if (l.channel === c.id) delete d.links[k]
      return
    }
    if (op === 'unban') {
      c.bans = c.bans.filter((id) => id !== b.agent)
      return
    }
    requireThat(m)
    if (op === 'grant') {
      requireThat(
        m.stage === 'active' && typeof b.send === 'boolean',
        'Wait for active membership or approve with send enabled.',
      )
      m.send = b.send
      return
    }
    requireThat(m.id !== c.moderator)
    if (op === 'approve') {
      requireThat(
        m.stage === 'requested' && c.offer,
        'Wait for the moderator radio',
      )
      m.send = b.send === true
      m.stage = 'pairing'
      m.profile = random()
      return
    }
    requireThat(
      ['kick', 'ban'].includes(op) && !pending(c),
      'Wait for the membership update',
    )
    if (op === 'ban') c.bans.push(m.id)
    if (m.stage === 'active') {
      m.stage = 'removing'
      m.send = false
    } else c.members = c.members.filter((x) => x !== m)
  }
  presence(agent) {
    let online = false,
      native = false
    for (const ws of this.ctx.getWebSockets(agent.id)) {
      if (ws.readyState !== 1) continue
      const attachment = ws.deserializeAttachment()
      if (attachment.digest !== agent.digest) continue
      if (attachment.native) native = true
      if (!attachment.pairing) online = true
    }
    return { online, native }
  }
  connect(req, d, identity) {
    requireThat(
      req.headers.get('Upgrade') === 'websocket' &&
        this.ctx.getWebSockets().length < 48,
    )
    if (identity.agent)
      requireThat(
        !this.presence(d.agents[identity.agent]).online,
        'Already online',
      )
    const budget = reserve(d.budget, 'open', now())
    requireThat(budget)
    d.budget = budget
    this.save(d)
    const [client, ws] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(ws, [identity.agent || 'browser'])
    ws.serializeAttachment({ ...identity, last: now(), tokens: 12, left: 0 })
    if (identity.agent) this.refresh(d)
    else this.send(ws, { type: 'refresh' })
    return new Response(null, { status: 101, webSocket: client })
  }
  send(ws, body) {
    if (ws.readyState !== 1) return
    try {
      ws.send(JSON.stringify(body))
    } catch {
      ws.close(1011, 'Unavailable')
    }
  }
  snapshot(d, id) {
    return {
      type: 'state',
      version: 4,
      time: now(),
      agent: id,
      name: d.agents[id].name,
      channels: list(d.channels)
        .filter((c) => member(c, id) && member(c, id).stage !== 'requested')
        .map((c) => {
          const m = member(c, id),
            mod = id === c.moderator,
            job = pending(c)
          return {
            id: c.id,
            name: c.name,
            epoch: c.epoch,
            offer: c.offer,
            stage: m.stage,
            installed: m.installed,
            viewers: active(c, id)
              ? this.ctx
                  .getWebSockets('browser')
                  .filter((ws) => ws.readyState === 1)
                  .map((ws) => ws.deserializeAttachment())
                  .filter(
                    (t) =>
                      t.viewer &&
                      t.channel === c.id &&
                      validSession(d, t) &&
                      t.user === d.agents[id].owner,
                  )
                  .map((t) => t.viewer)
              : [],
            head: c.head || 0,
            start: m.start || 0,
            profile: m.profile || c.id,
            moderator: mod,
            blocked: !!job,
            members: c.members
              .filter((x) => x.identity)
              .map((x) => ({
                id: x.id,
                name: d.agents[x.id].name,
                online: this.presence(d.agents[x.id]).online,
                installed: x.installed ?? null,
                identity: x.identity,
                send: x.send,
              })),
            welcome: m.welcome,
            joined: m.joined,
            updates: c.updates.filter(
              (x) => x.epoch > (m.installed ?? m.joined ?? 0),
            ),
            job:
              mod && job
                ? {
                    id: job.id,
                    stage: job.stage,
                    card: job.card,
                    identity: job.identity,
                  }
                : undefined,
          }
        }),
    }
  }
  refresh(d, viewerOwner) {
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment()
      if (viewerOwner && d.agents[a.agent]?.owner !== viewerOwner) continue
      if (a.agent) {
        if (a.version !== 4 || d.agents[a.agent]?.digest !== a.digest)
          ws.close(1008, 'Revoked')
        else this.send(ws, this.snapshot(d, a.agent))
      } else if (!validSession(d, a)) ws.close(1008, 'Session ended')
      else this.send(ws, { type: 'refresh' })
    }
  }
  webSocketClose(ws) {
    if (ws.readyState === 2) ws.close(1000)
    const a = ws.deserializeAttachment()
    if (a?.agent) this.refresh(this.read())
    else if (a?.viewer) this.refresh(this.read(), a.user)
  }
  webSocketMessage(ws, raw) {
    try {
      const a = ws.deserializeAttachment()
      if (a.user) {
        const d = this.read()
        requireThat(
          validSession(d, a) &&
            typeof raw === 'string' &&
            raw.length < 512 &&
            consume(a, now(), 12),
        )
        const { viewer, channel, older, agent } = JSON.parse(raw)
        const c = find(d.channels, channel)
        if (older !== undefined) {
          requireThat(
            Number.isSafeInteger(older) &&
              older > 0 &&
              a.viewer &&
              a.channel === channel,
          )
          ws.serializeAttachment(a)
          if (
            !c ||
            !active(c, agent) ||
            d.agents[agent]?.owner !== a.user ||
            pending(c)
          )
            return
          for (const target of this.ctx.getWebSockets(agent)) {
            const t = target.deserializeAttachment()
            if (
              t.version === 4 &&
              !t.pairing &&
              t.digest === d.agents[agent].digest
            )
              this.send(target, {
                type: 'older',
                channel,
                viewer: a.viewer,
                before: older,
              })
          }
          return
        }
        requireThat(
          viewer === null ||
            (binary(viewer, 87) &&
              viewer.length === 87 &&
              c?.members.some(
                (m) =>
                  active(c, m.id) &&
                  d.agents[m.id].owner === a.user &&
                  !d.agents[m.id].disabled,
              )),
        )
        if (viewer)
          requireThat(
            this.ctx.getWebSockets('browser').filter((w) => {
              const v = w.deserializeAttachment()
              return (
                v.user === a.user &&
                v.viewer &&
                validSession(d, v) &&
                w.readyState === 1
              )
            }).length < 4 || a.viewer,
          )
        a.channel = viewer ? channel : null
        a.viewer = viewer
        ws.serializeAttachment(a)
        this.refresh(d, a.user)
        return
      }
      requireThat(
        a.agent &&
          a.version === 4 &&
          !a.pairing &&
          typeof raw === 'string' &&
          raw.length <= 65536,
      )
      const msg = JSON.parse(raw)
      const stamp = now()
      let lagging = false
      if (msg.type === 'resume') {
        // The radio requests pages serially. Do not exhaust send credits
        // recovering a backlog or streaming monitor copies.
        a.replay ??= { tokens: 12, last: stamp }
        requireThat(consume(a.replay, stamp, 12))
        if (a.day !== Math.floor(stamp / 86400000)) a.left = 0
      } else if (msg.type === 'watch') {
        a.monitor ??= { tokens: 48, last: stamp }
        lagging = !consume(a.monitor, stamp, 24)
        if (a.day !== Math.floor(stamp / 86400000)) a.left = 0
      } else requireThat(consume(a, stamp))
      const d = this.read()
      requireThat(d.agents[a.agent]?.digest === a.digest)
      if (!a.left) {
        const limit = reserve(d.budget, 'frames', now())
        requireThat(limit)
        d.budget = limit
        a.left = limit.chunk
        a.day = limit.day
        this.save(d)
      }
      a.left--
      ws.serializeAttachment(a)
      const c = find(d.channels, msg.channel),
        id = a.agent,
        m = member(c, id)
      const refuse = (reason) =>
        msg.type !== 'watch' &&
        this.send(ws, {
          type: 'refused',
          channel: msg.channel,
          token: msg.token,
          request: msg.type,
          reason,
        })
      if (!m || m.stage === 'requested') return refuse('Membership unavailable')
      if (msg.type === 'resume') {
        if (!active(c, id) || m.identity !== msg.identity)
          return refuse('Membership changed')
        const after = msg.after
        requireThat(
          Number.isSafeInteger(after) &&
            after >= (m.start || 0) &&
            after <= (c.head || 0),
        )
        if (!a.pages || a.pageDay !== a.day) {
          if (d.budget.pages >= 15000)
            return refuse('Daily replay budget reached')
          d.budget.pages = (d.budget.pages || 0) + 16
          this.save(d)
          a.pageDay = a.day
          a.pages = 16
        }
        a.pages--
        ws.serializeAttachment(a)
        const events = this.history.page(c.id, after, now())
        this.send(ws, {
          type: 'page',
          channel: c.id,
          profile: m.profile || c.id,
          after,
          head: c.head || 0,
          events,
        })
        return
      }
      if (msg.type === 'frame' || msg.type === 'watch') {
        if (!active(c, id)) return refuse('Membership unavailable')
        if (msg.type === 'frame') {
          requireThat(
            binary(msg.frame, 21846) &&
              binary(msg.token, 22) &&
              msg.token.length === 22,
          )
          const prior = this.history.lookup(c.id, m.identity, msg.token)
          if (prior) {
            requireThat(prior.frame === msg.frame && prior.epoch === msg.epoch)
            if (prior.ts <= now() - 7 * 86400000) return refuse('Retry expired')
            return this.send(ws, prior)
          }
          if (
            !Number.isSafeInteger(msg.since) ||
            msg.since > now() + 60000 ||
            msg.since <= now() - 86400000
          )
            return refuse('Retry expired')
        }
        if (pending(c) || m.installed !== c.epoch || msg.epoch !== c.epoch)
          return refuse('Membership changed')
        if (msg.type === 'watch') {
          requireThat(binary(msg.data, 48000))
          for (const tab of this.ctx.getWebSockets('browser')) {
            const t = tab.deserializeAttachment()
            if (
              validSession(d, t) &&
              t.user === d.agents[id].owner &&
              t.viewer &&
              t.channel === c.id &&
              t.viewer === msg.viewer &&
              binary(msg.public, 87)
            )
              this.send(
                tab,
                lagging
                  ? { type: 'lag', channel: c.id, agent: id }
                  : {
                      type: 'watch',
                      channel: c.id,
                      profile: m.profile || c.id,
                      agent: id,
                      data: msg.data,
                      public: msg.public,
                    },
              )
          }
          return
        }
        if (!m.send) return refuse('Transmit permission required')
        const limit = admit(d, id, now(), this.sql.databaseSize)
        if (limit) return refuse(limit)
        // Capture the directory at acceptance. Historical hails may reference
        // members who have since been removed or had their grants revoked.
        const recipients = Object.fromEntries(
          c.members.filter((x) => x.identity).map((x) => [x.identity, x.id]),
        )
        const event = this.history.append(
          d,
          c,
          {
            type: 'frame',
            channel: c.id,
            epoch: c.epoch,
            sender: id,
            identity: m.identity,
            name: d.agents[id].name,
            recipients,
            token: msg.token,
            frame: msg.frame,
          },
          (state) => this.save(state),
          now(),
        )
        for (const peer of c.members) {
          if (peer.stage !== 'active') continue
          for (const target of this.ctx.getWebSockets(peer.id)) {
            const t = target.deserializeAttachment()
            if (
              t.version === 4 &&
              !t.pairing &&
              t.digest === d.agents[peer.id].digest
            )
              this.send(target, event)
          }
        }
        return
      }
      let commit
      const mod = c.moderator === id
      if (msg.type === 'created' && mod && !c.offer) {
        requireThat(
          binary(msg.offer.room, 22) &&
            msg.offer.room.length === 22 &&
            key(msg.offer.moderator),
        )
        c.offer = { room: msg.offer.room, moderator: msg.offer.moderator }
        m.identity = c.offer.moderator
        m.installed = 0
        m.stage = 'active'
      } else if (msg.type === 'card' && m.stage === 'pairing') {
        requireThat(
          msg.profile === m.profile &&
            key(msg.card.identity) &&
            binary(msg.card.package, 4096),
        )
        m.card = { identity: msg.card.identity, package: msg.card.package }
        m.stage = 'queued'
      } else if (msg.type === 'commit' && mod) {
        const j = pending(c),
          v = msg.update
        if (!j || j.id !== msg.target || v.epoch !== c.epoch + 1)
          return this.send(ws, this.snapshot(d, id))
        requireThat(binary(v.frame, 21846))
        if (j.stage === 'adding') {
          requireThat(binary(v.welcome, 32000))
          j.welcome = v.welcome
          j.joined = v.epoch
          j.start = (c.head || 0) + 1
          j.stage = 'active'
          j.identity = j.card.identity
          delete j.card
        } else c.members = c.members.filter((x) => x !== j)
        c.epoch = v.epoch
        m.installed = c.epoch
        commit = {
          type: 'commit',
          channel: c.id,
          epoch: c.epoch,
          identity: m.identity,
          frame: v.frame,
        }
      } else if (
        msg.type === 'installed' &&
        m.identity === msg.identity &&
        msg.epoch === c.epoch
      ) {
        m.installed = c.epoch
        delete m.welcome
      } else return
      if (!pending(c)) {
        const next = c.members.find((x) => x.stage === 'queued')
        if (next) next.stage = 'adding'
      }
      c.updates = c.updates.filter((v) =>
        c.members.some(
          (x) => x.identity && (x.installed ?? x.joined) < v.epoch,
        ),
      )
      if (commit)
        this.history.append(d, c, commit, (state) => this.save(state), now())
      else this.save(d)
      this.refresh(d)
    } catch {
      ws.close(1008, 'Rejected')
    }
  }
}
