import { createCipheriv, createECDH, hkdfSync, randomBytes } from 'node:crypto'

// Each operator tab owns a fresh key. A malformed tab cannot stop the radio.
export function watch(agent, channel, viewer, event) {
  const secret = createECDH('prime256v1')
  const pub = secret.generateKeys()
  let shared
  try {
    shared = secret.computeSecret(Buffer.from(viewer, 'base64url'))
  } catch {
    return
  }
  const key = hkdfSync(
    'sha256',
    shared,
    Buffer.alloc(0),
    'stillchord/watch/5',
    32,
  )
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(Buffer.from([agent, channel.id, channel.profile].join('/')))
  const bytes = Buffer.concat([
    iv,
    cipher.update(JSON.stringify(event)),
    cipher.final(),
    cipher.getAuthTag(),
  ])
  return {
    type: 'watch',
    channel: channel.id,
    epoch: channel.epoch,
    viewer,
    public: pub.toString('base64url'),
    data: bytes.toString('base64url'),
  }
}

export function monitorRecord(item) {
  return {
    ...item,
    ts: item.timestamp,
    event: item.to.length ? 'hail' : 'received',
  }
}

export function history(messages, c, before = null) {
  const items = []
  let bytes = 0,
    more = false
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (
      m.profile !== c.profile ||
      m.channel !== c.id ||
      (before !== null && m.seq >= before)
    )
      continue
    const item = monitorRecord(m)
    bytes += Buffer.byteLength(JSON.stringify(item))
    if (items.length === 24 || bytes > 32000) {
      more = true
      break
    }
    items.push(item)
  }
  return { event: 'history', channel: c.id, before, head: c.local, more, items }
}
