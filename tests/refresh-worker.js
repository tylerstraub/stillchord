// Run Operations.refresh in workerd with deterministic socket attachments.
// Count reads directly so the check is independent of host speed.
import { Operations } from '../relay/operations.js'

export default {
  fetch() {
    const sockets = []
    let reads = 0,
      rosterReads = 0
    function socket(tag, attachment) {
      const ws = {
        tag,
        attachment,
        readyState: 1,
        deserializeAttachment() {
          reads++
          return { ...attachment }
        },
        send(raw) {
          this.message = JSON.parse(raw)
        },
        close() {
          this.readyState = 3
        },
      }
      sockets.push(ws)
      return ws
    }
    const ctx = {
      getWebSockets(tag) {
        return sockets.filter(
          (s) => s.readyState === 1 && (!tag || s.tag === tag),
        )
      },
    }
    const gateway = Object.create(Operations.prototype, {
      ctx: { value: ctx },
      sql: { value: { exec: () => ({ toArray: () => [] }) } },
    })
    const d = { agents: {}, channels: {}, sessions: {} }
    const radios = [],
      tabs = []
    for (let i = 0; i < 16; i++) {
      const id = 'pilot' + i
      d.agents[id] = { id, name: id, digest: id, owner: 'owner' + (i % 4) }
      radios.push(socket(id, { agent: id, digest: id, version: 5 }))
    }
    for (let i = 0; i < 4; i++) {
      const id = 'room' + i
      d.channels[id] = {
        id,
        name: id,
        moderator: 'pilot0',
        epoch: 1,
        members: Object.keys(d.agents).map((id) => ({
          id,
          installed: 1,
          stage: 'active',
          get identity() {
            rosterReads++
            return id
          },
          send: true,
        })),
      }
      for (let j = 0; j < 2; j++) {
        const user = 'owner' + ((i + j) % 4)
        const session = 'session' + tabs.length
        d.sessions[session] = { user, until: Date.now() + 60000 }
        tabs.push(
          socket('browser', { user, session, channel: id, viewer: id + user }),
        )
      }
    }
    function refresh(owner) {
      reads = rosterReads = 0
      for (const ws of sockets) delete ws.message
      gateway.refresh(d, owner)
      return {
        reads,
        rosterReads,
        roster: radios[0].message.channels[0].members.map((m) => [
          m.id,
          m.online,
        ]),
        jobs: radios.map((ws) => ws.message?.channels[0].job?.id),
        radios: radios.map((ws) => ws.message?.channels.map((c) => c.viewers)),
        tabs: tabs.map((ws) => ws.message?.type),
      }
    }
    const full = refresh()
    const scoped = refresh('owner0')
    d.channels.room0.members[4].stage = 'removing'
    delete d.sessions.session1
    const changed = refresh()
    radios[14].attachment.pairing = true
    d.agents.pilot15.digest = 'replaced'
    d.sessions.session0.until = 0
    const expired = refresh()
    return Response.json({ full, scoped, changed, expired })
  },
}
