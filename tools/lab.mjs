import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { setTimeout as delay } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'
import { gateway } from './lab/gateway.mjs'
import { login } from './lab/operator.mjs'
import { open, pair } from '../client/sdk.mjs'

export async function until(fn) {
  for (let i = 0; i < 400; i++) {
    if (await fn()) return
    await delay(50)
  }
  throw Error('Timed out waiting for local synchronization')
}
export async function launch(count = 3) {
  if (!Number.isInteger(count) || count < 1 || count > 16)
    throw Error('Choose 1–16 radios')
  const root = mkdtempSync(join(tmpdir(), 'stillchord-lab-'))
  const worker = gateway()
  const pilots = []
  async function close() {
    await Promise.allSettled(pilots.map((p) => p.radio?.close()))
    await worker.dispose()
    rmSync(root, { recursive: true, force: true, maxRetries: 5 })
  }
  try {
    const { origin } = await worker.ready
    const owner = await login(origin, 101)
    let channel
    for (let i = 0; i < count; i++) {
      const seat = 101 + i,
        name = 'Pilot ' + seat
      const api = i ? await login(origin, seat) : owner
      const id = i
        ? await api('redeem', {
            name,
            link: await owner('invite', { channel }),
          })
        : await api('register', { name })
      const proof = await api('pair', { agent: id })
      const home = join(root, String(seat))
      await pair(origin.replace('http:', 'ws:') + '|' + id + '|' + proof, {
        home,
      })
      const start = () => open({ as: id, home, serveLocal: true })
      const radio = await start()
      pilots.push({ seat, home, id, radio, start, api })
      if (i) await owner('approve', { channel, agent: id, send: true })
      else channel = await owner('create', { name: 'Survey', agent: id })
      await until(async () =>
        (await Promise.all(pilots.map((p) => p.radio.request('status')))).every(
          (r) =>
            r.data.items.some(
              (c) =>
                c.id === channel &&
                c.epoch === i &&
                c.state === 'ready' &&
                c.send,
            ),
        ),
      )
      if (count > 4) await delay(1000)
    }
    return { root, origin, channel, pilots, close }
  } catch (e) {
    await close()
    throw e
  }
}

// A Survey shift already in progress, with all three radios still live.
export async function launchTraffic() {
  const lab = await launch(3)
  try {
    const { channel, pilots } = lab
    const [lead, scout, relay] = pilots
    const sent = []
    async function transmit(pilot, text, options = {}) {
      const action = options.id ? 'reply' : options.to ? 'hail' : 'broadcast'
      const { data } = await pilot.radio.request(action, {
        channel,
        text,
        ...options,
      })
      if (data.status !== 'accepted')
        throw Error(`Survey transmission ${sent.length + 1} was ${data.status}`)
      sent.push(data.id)
      return data.id
    }

    await transmit(
      relay,
      'Morning watch open. Survey grid runs from Glass Reef to the eastern shelf.',
    )
    await transmit(
      lead,
      'Taking the inner loop. Two spare marker buoys aboard.',
    )
    await transmit(scout, 'Can you check the drift on buoy Kestrel?', {
      to: [lead.id],
      attention: true,
    })
    await transmit(lead, 'Kestrel is holding steady against the ridge.', {
      to: [scout.id],
    })
    await transmit(
      relay,
      'Please confirm your position before the next sweep.',
      { to: [scout.id], attention: true },
    )
    await transmit(scout, 'I can see your trail from the north rim.', {
      to: [lead.id],
    })
    await transmit(
      lead,
      [
        'Glass Reef survey log, inner loop. The old charts show a single gravel bar across the mouth of the inlet.',
        'At low light it splits into two narrow bands with a clear gap between them. The brighter band is a reflection off the ice shelf.',
        'I took readings from both ends of the gap and marked the western edge with a green buoy.',
        'Look for the paired shadows just south of Kestrel when comparing the next pass. The full set of readings is filed under GR-47.',
      ].join(' '),
    )
    const check = await transmit(
      relay,
      'Both loops, report remaining marker stock for the handoff.',
      {
        to: [lead.id, scout.id],
        attention: true,
      },
    )
    await transmit(
      lead,
      'Is the eastern shelf still in range of your receiver?',
      { to: [relay.id], attention: true },
    )
    await transmit(
      scout,
      'North rim sweep complete. Heading east along the shelf.',
    )
    await transmit(
      relay,
      'Please send the reference for your inner loop readings.',
      { to: [lead.id], attention: true },
    )
    await transmit(lead, 'The ice has cleared around the old mooring.', {
      to: [relay.id],
    })
    await transmit(scout, 'Three markers left on the outer loop.', {
      id: check,
    })
    await transmit(
      relay,
      'Can you both see the new green buoy from your current positions?',
      {
        to: [lead.id, scout.id],
        attention: true,
      },
    )

    for (const { radio } of pilots)
      await until(async () => {
        const { data } = await radio.request('history', {
          channel,
          limit: sent.length,
          sort: 'oldest',
        })
        return sent.every((id, i) => data.items[i]?.id === id)
      })
    return lab
  } catch (error) {
    await lab.close()
    throw error
  }
}

// One live moderator, with additional characters in the operator console.
export async function launchFleet() {
  const lab = await launch(1)
  try {
    const [{ api, id, radio }] = lab.pilots
    const freight = await api('create', { name: 'Freight', agent: id })
    const gateway = lab.origin.replace('http:', 'ws:')
    // Leave the extra radios offline and the original seat unambiguous.
    for (const name of ['Cora Vale', 'Lumen Ray']) {
      const agent = await api('register', { name })
      const proof = await api('pair', { agent })
      await pair(gateway + '|' + agent + '|' + proof, {
        home: join(lab.root, 'fleet'),
      })
    }
    await api('register', { name: 'Mira Sol' })
    const suspended = await api('register', { name: 'Rowan Ash' })
    await api('disable', { agent: suspended })
    await api('pair', { agent: await api('register', { name: 'Tess Bay' }) })

    const guest = await login(lab.origin, 102)
    await guest('redeem', {
      name: 'Pilot 102',
      link: await api('invite', { channel: lab.channel }),
    })
    await until(async () =>
      (await radio.request('status')).data.items.some(
        (c) => c.id === freight && c.state === 'ready',
      ),
    )
    return lab
  } catch (error) {
    await lab.close()
    throw error
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const lab =
    process.argv[2] === 'fleet'
      ? await launchFleet()
      : process.argv[2] === 'traffic'
        ? await launchTraffic()
        : await launch(Number(process.argv[2] ?? 3))
  // A terminal interrupt can stop the local worker before dispose resolves.
  const discard = () =>
    rmSync(lab.root, { recursive: true, force: true, maxRetries: 5 })
  process.once('exit', discard)
  console.log(
    JSON.stringify({
      root: lab.root,
      origin: lab.origin,
      channel: lab.channel,
      seats: lab.pilots.map((p) => p.seat),
    }),
  )
  await new Promise((done) => {
    process.once('SIGINT', done)
    process.once('SIGTERM', done)
  })
  await lab.close()
  process.off('exit', discard)
}
