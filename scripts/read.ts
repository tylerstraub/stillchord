import assert from 'node:assert/strict'
import { agent, inbox, ReadOnlyNoticeClient } from '../src/index.js'
import { localnetSource } from '../src/localnet.js'

const [network, pkg, assembly, mode, revision, owner] = process.argv.slice(2)
assert.ok(network && pkg && assembly)
const scope = { network, tenant: 'standalone', assembly }
const source = localnetSource(network, pkg, assembly)
const rider = new ReadOnlyNoticeClient(source)
const pilot = new ReadOnlyNoticeClient(source)
const greeting = await inbox(rider, scope)
const info = await agent(pilot, scope)
if (mode === 'blank' || mode === 'expired') {
  assert.equal(greeting, undefined)
  assert.equal(info, undefined)
  assert.equal(!!await source.current(scope), mode === 'expired')
  console.log(mode, '· no active notice')
} else {
  assert.equal(mode, 'active')
  assert.ok(greeting?.alert && info?.alert)
  assert.equal(info.publisher, owner)
  assert.equal(info.revision, Number(revision))
  assert.deepEqual(info.services, ['market.buy_orders', 'freight.inquiries'])
  assert.deepEqual(greeting.services, info.services)
  assert.equal((await inbox(rider, scope))?.alert, false)
  assert.equal((await agent(pilot, scope))?.alert, false)
  console.log(greeting.text, '\nRevision', info.revision, info.services)
}
