import { readFileSync } from 'node:fs'
import { agent, inbox, MemoryMarket, ReadOnlyNoticeClient } from '../src/index.js'

const scope = { network: 'fixture', tenant: 'demo', assembly: 'terminal-59' }
const operator = 'operator-7'
const market = new MemoryMarket(scope, operator)
const fixture = JSON.parse(readFileSync(process.argv[2] ?? 'examples/market-notice.json', 'utf8'))
await market.writer.publish(operator, fixture)
let now = Date.parse('2026-12-15T12:00:00Z')
const rider = new ReadOnlyNoticeClient(market.source, () => now)
const pilot = new ReadOnlyNoticeClient(market.source, () => now)

console.log('STILLCHORD / SIMULATED MARKET /', new Date(now).toISOString())
const greeting = await inbox(rider, scope)
console.log('RIDER\n' + (greeting?.text ?? 'No active notice'))
console.log('AGENT\n' + JSON.stringify(await agent(pilot, scope) ?? null, null, 2))
console.log('Repeat visit alerts', (await inbox(rider, scope))?.alert, (await agent(pilot, scope))?.alert)
now = fixture.expires_ms
console.log('Active at expiry', !!await inbox(rider, scope), !!await agent(pilot, scope))
