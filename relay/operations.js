// One small, independent community per deployment.
import { DurableObject } from 'cloudflare:workers'
import { decode } from '../client/json.mjs'
import { History, admit } from './history.js'
import { reserve, consume } from './limits.js'
import {
  active,
  changeDirectory,
  find,
  member,
  operatorView,
  pending,
  requireThat,
  validSession,
} from './directory.js'
import { applyMembership, binary } from './radio.js'
import { protocol, radioSnapshots } from './snapshots.js'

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
const list = Object.values
const blank = () => ({
  users: {},
  sessions: {},
  agents: {},
  channels: {},
  links: {},
})
export class Operations extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    // Roster text is public to the gateway. Keep it separate from history
    // and out of hibernation attachments, which have small byte limits.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS statuses(
      profile TEXT PRIMARY KEY, session TEXT NOT NULL, body TEXT NOT NULL,
      created INTEGER NOT NULL, expires INTEGER NOT NULL)`)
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
      if (req.headers.get('X-Radio-Version') !== String(protocol))
        return reply(
          { error: 'Unsupported radio protocol', version: protocol },
          426,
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
        entry.disabled = false
        delete entry.pair
      }
      const a = list(d.agents).find((x) => x.digest === digest && !x.disabled)
      requireThat(a)
      return this.connect(req, d, {
        agent: a.id,
        digest,
        sessionId: random(),
        version: protocol,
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
      body = decode(await req.arrayBuffer())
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
      const result = changeDirectory(
        d,
        s,
        body,
        this.env.DISCORD_OWNER_ID,
        now(),
      )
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
    // A character can appear in the directory and several rosters.
    const cache = new Map()
    const status = (agent) => {
      if (!cache.has(agent.id)) cache.set(agent.id, this.presence(agent))
      return cache.get(agent.id)
    }
    return operatorView(d, s, this.env.DISCORD_OWNER_ID, status, now())
  }
  presence(agent) {
    let online = false
    for (const ws of this.ctx.getWebSockets(agent.id)) {
      if (ws.readyState !== 1) continue
      const attachment = ws.deserializeAttachment()
      if (attachment.digest !== agent.digest) continue
      if (!attachment.pairing) online = true
    }
    return { online }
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
  connections() {
    return this.ctx
      .getWebSockets()
      .map((ws) => [ws, ws.deserializeAttachment()])
  }
  snapshot(directory, connections = this.connections(), prune = false) {
    const statuses = new Map()
    const rows = this.sql.exec('SELECT * FROM statuses').toArray()
    if (rows.length) {
      const allowed = new Set()
      if (prune) {
        for (const c of list(directory.channels))
          for (const m of c.members)
            if (m.stage === 'active' && m.send) allowed.add(m.profile)
      }
      for (const row of rows) {
        if (row.expires <= now() || (prune && !allowed.has(row.profile)))
          this.sql.exec('DELETE FROM statuses WHERE profile=?', row.profile)
        else statuses.set(row.profile, row)
      }
    }
    return radioSnapshots(directory, connections, statuses)
  }
  refresh(d, viewerOwner) {
    const connections = this.connections()
    const snapshot = this.snapshot(d, connections, !viewerOwner)
    for (const [ws, a] of connections) {
      if (viewerOwner && d.agents[a.agent]?.owner !== viewerOwner) continue
      if (a.agent) {
        if (a.version !== protocol || d.agents[a.agent]?.digest !== a.digest)
          ws.close(1008, 'Revoked')
        else this.send(ws, snapshot(a.agent))
      } else if (!validSession(d, a)) ws.close(1008, 'Session ended')
      else this.send(ws, { type: 'refresh' })
    }
  }
  webSocketClose(ws) {
    if (ws.readyState === 2) ws.close(1000)
    const a = ws.deserializeAttachment()
    if (a?.agent) {
      this.sql.exec('DELETE FROM statuses WHERE session=?', a.sessionId)
      this.refresh(this.read())
    } else if (a?.viewer) this.refresh(this.read(), a.user)
  }
  browserMessage(ws, a, raw) {
    const d = this.read()
    requireThat(
      validSession(d, a) &&
        typeof raw === 'string' &&
        raw.length < 512 &&
        consume(a, now(), 12),
    )
    const { viewer, channel, older, agent } = decode(raw)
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
          t.version === protocol &&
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
  }
  webSocketMessage(ws, raw) {
    try {
      const attachment = ws.deserializeAttachment()
      if (attachment.user) return this.browserMessage(ws, attachment, raw)
      requireThat(
        attachment.agent &&
          attachment.version === protocol &&
          !attachment.pairing &&
          typeof raw === 'string' &&
          raw.length <= 65536,
      )
      const msg = decode(raw)
      const stamp = now()
      let lagging = false
      if (msg.type === 'status') {
        // Permit a bounded all-channel update without spending chat credits.
        attachment.activity ??= { tokens: 24, last: stamp }
        if (!consume(attachment.activity, stamp, 12))
          return this.send(ws, {
            type: 'refused',
            channel: msg.channel,
            token: msg.token,
            request: 'status',
            reason: 'Status rate limit reached',
          })
        if (attachment.day !== Math.floor(stamp / 86400000)) attachment.left = 0
      } else if (msg.type === 'resume') {
        // The radio requests pages serially. Do not exhaust send credits
        // recovering a backlog or streaming monitor copies.
        attachment.replay ??= { tokens: 12, last: stamp }
        requireThat(consume(attachment.replay, stamp, 12))
        if (attachment.day !== Math.floor(stamp / 86400000)) attachment.left = 0
      } else if (msg.type === 'watch') {
        attachment.monitor ??= { tokens: 48, last: stamp }
        lagging = !consume(attachment.monitor, stamp, 24)
        if (attachment.day !== Math.floor(stamp / 86400000)) attachment.left = 0
      } else requireThat(consume(attachment, stamp))
      const directory = this.read()
      requireThat(
        directory.agents[attachment.agent]?.digest === attachment.digest,
      )
      if (!attachment.left) {
        const limit = reserve(directory.budget, 'frames', now())
        requireThat(limit)
        directory.budget = limit
        attachment.left = limit.chunk
        attachment.day = limit.day
        this.save(directory)
      }
      attachment.left--
      ws.serializeAttachment(attachment)
      if (msg.type === 'heartbeat')
        return this.send(ws, this.snapshot(directory)(attachment.agent))
      const channel = find(directory.channels, msg.channel),
        id = attachment.agent,
        sender = member(channel, id)
      const refuse = (reason) =>
        msg.type !== 'watch' &&
        this.send(ws, {
          type: 'refused',
          channel: msg.channel,
          token: msg.token,
          request: msg.type,
          reason,
        })
      if (!sender || sender.stage === 'requested')
        return refuse('Membership unavailable')
      const route = { directory, channel, sender }
      if (msg.type === 'status') {
        if (sender.stage !== 'active' || !sender.send)
          return refuse('Transmit permission required')
        if (pending(channel) || sender.installed !== channel.epoch)
          return refuse('Membership changed')
        if (!binary(msg.token, 128)) return refuse('Invalid token')
        const ttl = msg.ttl === undefined ? 1800000 : msg.ttl
        let status = null
        if (msg.text === null) {
          this.sql.exec('DELETE FROM statuses WHERE profile=?', sender.profile)
        } else {
          if (
            typeof msg.text !== 'string' ||
            !msg.text.trim() ||
            [...msg.text].length > 160 ||
            /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(msg.text) ||
            !Number.isSafeInteger(ttl) ||
            ttl <= 0 ||
            ttl > 86400000
          )
            return refuse('Invalid status')
          status = { text: msg.text, set: stamp, expires: stamp + ttl }
          this.sql.exec(
            'INSERT OR REPLACE INTO statuses VALUES(?,?,?,?,?)',
            sender.profile,
            attachment.sessionId,
            msg.text,
            stamp,
            status.expires,
          )
        }
        // Piggyback on the next heartbeat instead of broadcasting every edit.
        return this.send(ws, {
          type: 'status',
          channel: channel.id,
          token: msg.token,
          status,
        })
      }
      if (msg.type === 'resume') {
        if (
          sender.stage !== 'active' ||
          sender.profile !== msg.profile ||
          sender.identity !== msg.identity
        )
          return refuse('Membership changed')
        return this.replay(ws, attachment, route, msg.after, refuse)
      }
      if (msg.type === 'frame' || msg.type === 'watch') {
        if (sender.stage !== 'active') return refuse('Membership unavailable')
        // A retry can recover its original acceptance after a grant
        // changes. Check current permissions before appending new traffic.
        if (msg.type === 'frame') {
          requireThat(
            binary(msg.frame, 21846) &&
              binary(msg.token, 22) &&
              msg.token.length === 22,
          )
          const prior = this.history.lookup(
            channel.id,
            sender.identity,
            msg.token,
          )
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
        if (
          pending(channel) ||
          sender.installed !== channel.epoch ||
          msg.epoch !== channel.epoch
        )
          return refuse('Membership changed')
        if (msg.type === 'watch')
          return this.forwardMonitor(route, msg, lagging)
        return this.publishFrame(route, msg, refuse)
      }
      const change = applyMembership(channel, sender, msg)
      if (!change) return refuse('Unexpected membership operation')
      if (change.resync) {
        const snapshot = this.snapshot(directory)
        return this.send(ws, snapshot(id))
      }
      if (change.commit)
        this.history.append(
          directory,
          channel,
          change.commit,
          (state) => this.save(state),
          now(),
        )
      else this.save(directory)
      this.refresh(directory)
    } catch {
      ws.close(1008, 'Rejected')
    }
  }

  replay(ws, attachment, { directory, channel, sender }, after, refuse) {
    requireThat(
      Number.isSafeInteger(after) &&
        after >= (sender.start || 0) &&
        after <= (channel.head || 0),
    )
    if (!attachment.pages || attachment.pageDay !== attachment.day) {
      if (directory.budget.pages >= 15000)
        return refuse('Daily replay budget reached')
      directory.budget.pages = (directory.budget.pages || 0) + 16
      this.save(directory)
      attachment.pageDay = attachment.day
      attachment.pages = 16
    }
    attachment.pages--
    ws.serializeAttachment(attachment)
    const events = this.history.page(channel.id, after, now())
    this.send(ws, {
      type: 'page',
      channel: channel.id,
      profile: sender.profile,
      after,
      head: channel.head || 0,
      events,
    })
  }
  forwardMonitor({ directory, channel, sender }, msg, lagging) {
    const id = sender.id
    requireThat(binary(msg.data, 48000))
    for (const tab of this.ctx.getWebSockets('browser')) {
      const targetState = tab.deserializeAttachment()
      if (
        validSession(directory, targetState) &&
        targetState.user === directory.agents[id].owner &&
        targetState.viewer &&
        targetState.channel === channel.id &&
        targetState.viewer === msg.viewer &&
        binary(msg.public, 87)
      )
        this.send(
          tab,
          lagging
            ? { type: 'lag', channel: channel.id, agent: id }
            : {
                type: 'watch',
                channel: channel.id,
                profile: sender.profile,
                agent: id,
                data: msg.data,
                public: msg.public,
              },
        )
    }
  }
  publishFrame({ directory, channel, sender }, msg, refuse) {
    const id = sender.id
    if (!sender.send) return refuse('Transmit permission required')
    const limit = admit(directory, id, now(), this.sql.databaseSize)
    if (limit) return refuse(limit)
    // Capture the directory at acceptance. Historical hails may reference
    // members who have since been removed or had their grants revoked.
    const recipients = Object.fromEntries(
      channel.members.filter((x) => x.identity).map((x) => [x.identity, x.id]),
    )
    const event = this.history.append(
      directory,
      channel,
      {
        type: 'frame',
        channel: channel.id,
        epoch: channel.epoch,
        sender: id,
        identity: sender.identity,
        name: directory.agents[id].name,
        recipients,
        token: msg.token,
        frame: msg.frame,
      },
      (state) => this.save(state),
      now(),
    )
    for (const peer of channel.members) {
      if (peer.stage !== 'active') continue
      for (const target of this.ctx.getWebSockets(peer.id)) {
        const targetState = target.deserializeAttachment()
        if (
          targetState.version === protocol &&
          !targetState.pairing &&
          targetState.digest === directory.agents[peer.id].digest
        )
          this.send(target, event)
      }
    }
  }
}
