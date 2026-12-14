import { localnetSource } from '../src/localnet.js'
import { setTimeout as delay } from 'node:timers/promises'

const [network, pkg, assembly, duration] = process.argv.slice(2)
if (!network || !pkg || !assembly) throw Error('Missing binding')
const source = localnetSource(network, pkg, assembly)
const end = Date.now() + Number(duration)
do {
  const snapshot = await source.current({ network, tenant: 'standalone', assembly })
  console.log('BEACON ' + JSON.stringify(snapshot?.record ?? null))
  await delay(700)
} while (Date.now() < end)
