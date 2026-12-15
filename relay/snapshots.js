import { member, pending, validSession } from './directory.js'

// Build once per synchronous refresh. Never retain viewer keys or presence
// across events. Only the public roster is shared across channel members.
export function radioSnapshots(directory, connections) {
  const online = new Set()
  const viewers = new Map()
  for (const [ws, a] of connections) {
    if (ws.readyState !== 1) continue
    if (a.agent) {
      if (!a.pairing && a.digest === directory.agents[a.agent]?.digest)
        online.add(a.agent)
    } else if (a.viewer && validSession(directory, a)) {
      const key = a.user + '/' + a.channel
      if (!viewers.has(key)) viewers.set(key, [])
      viewers.get(key).push(a.viewer)
    }
  }

  const rosters = new Map()
  function roster(channel) {
    if (!rosters.has(channel)) {
      const members = channel.members
        .filter((m) => m.identity)
        .map((m) => ({
          id: m.id,
          name: directory.agents[m.id].name,
          online: online.has(m.id),
          installed: m.installed ?? null,
          identity: m.identity,
          send: m.send,
        }))
      rosters.set(channel, members)
    }
    return rosters.get(channel)
  }

  return function snapshot(id) {
    const agent = directory.agents[id]
    const channels = []
    for (const c of Object.values(directory.channels)) {
      const m = member(c, id)
      if (!m || m.stage === 'requested') continue
      const mod = id === c.moderator
      const job = pending(c)
      channels.push({
        id: c.id,
        name: c.name,
        epoch: c.epoch,
        offer: c.offer,
        stage: m.stage,
        installed: m.installed,
        viewers:
          m.stage === 'active'
            ? viewers.get(agent.owner + '/' + c.id) || []
            : [],
        head: c.head || 0,
        start: m.start || 0,
        profile: m.profile || c.id,
        moderator: mod,
        blocked: !!job,
        members: roster(c),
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
      })
    }
    return {
      type: 'state',
      version: 4,
      time: Date.now(),
      agent: id,
      name: agent.name,
      channels,
    }
  }
}
