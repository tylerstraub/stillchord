import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { isNotice, type Notice } from '../src/notice.js'
import { agent, ReadOnlyNoticeClient } from '../src/clients.js'

const live = process.argv.includes('--live')
const start = Date.now()
const example: Notice = JSON.parse(readFileSync('examples/market-notice.json', 'utf8'))
const fixtures = [
  example,
  {
    ...example,
    assembly: 'relay-04',
    title: 'Cinder Relay · Freight window',
    publisher: 'carrier-4',
    body: 'The next carrier leaves for the outer belt at shift change. Bring sealed loads to berth four. The return leg is already full.',
    services: ['freight.inquiries'],
  },
  {
    ...example,
    assembly: 'yard-8',
    title: 'Sable Works · Alloy buy orders',
    publisher: 'foundry-8',
    body: 'The foundry is taking alloy deliveries at the south lock. Check the open order book for grades and quantities before unloading.',
    services: ['market.buy_orders'],
  },
  {
    ...example,
    assembly: 'drift-2',
    title: 'Drift Observatory · Signal report',
    publisher: 'observer-2',
    body: 'We heard the same three notes again, four minutes apart. If your receiver caught them too, keep the original recording.',
    services: [],
  },
  {
    ...example,
    assembly: 'kiln-6',
    title: 'Kiln Anchorage · Dock closure',
    publisher: 'dockmaster-6',
    body: 'The inner ring is closed for repairs. Crews will answer freight inquiries from the outer moorings.',
    services: ['freight.inquiries'],
  },
  {
    ...example,
    assembly: 'vault-3',
    title: 'Pale Archive · Materials wanted',
    publisher: 'archivist-3',
    body: 'Recovery crews are buying supplies for the next salvage run. Inspect the posted terms before making a delivery.',
    services: ['market.buy_orders'],
  },
].map((record, i) => ({
  ...record,
  issued_ms: start - [2, 14, 37, 58, 95, 154][i]! * 60000,
  expires_ms: start + [480, 90, 160, 360, 25, 240][i]! * 60000,
}))

// Keep revision memory across samples, including those between browser polls.
// The trusted local pipe carries snapshots from one pinned bulletin.
let candidate: Notice | undefined
const streamReader = new ReadOnlyNoticeClient({
  current: async () => candidate && { controller: candidate.publisher, record: candidate },
})
let feed: Notice[] = []
let received = 0
let ended = false
async function follow() {
  const input = createInterface({ input: process.stdin })
  let scope
  for await (const line of input) {
    if (!line.startsWith('BEACON ')) continue
    feed = []
    const value = JSON.parse(line.slice(7))
    if (value !== null && !isNotice(value)) continue
    candidate = value ?? undefined
    if (candidate && !scope) {
      const { network, tenant, assembly } = candidate
      scope = { network, tenant, assembly }
    }
    const result = scope && await streamReader.read(scope)
    if (result) feed = [result.notice]
    received = Date.now()
  }
  ended = true
  feed = []
}
if (live) {
  void follow().catch(() => {
    ended = true
    feed = []
    console.error('Stopped reading an invalid bulletin stream')
  })
}

async function snapshot() {
  const fresh = received && Date.now() - received < 4000
  const state = !live ? 'Demo' : ended ? 'Ended' : fresh ? 'Localnet' : received ? 'Offline' : 'Connecting'
  const records = !live ? fixtures : fresh ? feed : []
  const messages = []
  for (const record of records) {
    const reader = new ReadOnlyNoticeClient({
      current: async () => ({ controller: record.publisher, record }),
    })
    const scope = { network: record.network, tenant: record.tenant, assembly: record.assembly }
    const info = await agent(reader, scope)
    if (info) {
      const { alert, ...payload } = info
      messages.push({ record, payload })
    }
  }
  return { state, messages, fixtureStart: live ? undefined : start }
}

const files = new Map(
  ['index.html', 'style.css', 'app.js', 'orbit.js'].map((name) => [
    name === 'index.html' ? '/' : '/' + name,
    readFileSync('terminal/' + name),
  ]),
)
const port = process.argv.includes('--test') ? 0 : 5959
const server = createServer(async (req, res) => {
  const address = server.address()
  const path = req.url ?? ''
  const file = files.get(path)
  if (
    !address ||
    typeof address === 'string' ||
    req.headers.host !== '127.0.0.1:' + address.port ||
    req.method !== 'GET' ||
    (!file && path !== '/feed')
  )
    return res.writeHead(404).end()
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  )
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader(
    'Content-Type',
    (path === '/feed'
      ? 'application/json'
      : path === '/'
        ? 'text/html'
        : path.endsWith('.css')
          ? 'text/css'
          : 'text/javascript') + '; charset=utf-8',
  )
  res.end(file ?? JSON.stringify(await snapshot()))
})
server.listen(port, '127.0.0.1', () => {
  const bound = server.address()
  if (bound && typeof bound !== 'string') console.log('http://127.0.0.1:' + bound.port)
})
