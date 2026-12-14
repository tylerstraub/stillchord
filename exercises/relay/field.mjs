import { freight } from './freight.mjs'
import { setup, tick, mail } from './mail.mjs'
const [role, op, ...args] = process.argv.slice(2)
const usage = [
  'discover',
  'status',
  'inbox',
  'quote desk YOUR_MESSAGE_ID INTEGER_FEE',
  'note TO ID TEXT [PARENT]',
  'ack TO ID PARENT',
  'open COURIER FEE ASSET_ID',
  'counter VERSION FEE',
  'revise VERSION FEE',
  'accept VERSION',
  'cancel VERSION',
  'close',
  'claim TASK EPOCH VERSION',
  'renew TASK EPOCH VERSION',
  'complete TASK EPOCH VERSION RESULT',
  'deposit VERSION ID ITEM QUANTITY DESTINATION',
]
async function command() {
  if (role === 'control') {
    if (op === 'init') {
      await setup()
      return 'ready'
    }
    if (op === 'tick') return tick(+args[0], args.slice(1))
    return freight(role, op, args)
  }
  if (!usage.some((line) => line.split(' ')[0] === op))
    return {
      status: op === 'help' ? 'help' : 'unknown command',
      usage,
      hint: 'Fixture asset ID is test-unit. Read structured quotes in inbox. Choose terms yourself. Acceptance preserves the order version.',
    }
  return ['inbox', 'note', 'ack', 'quote'].includes(op) ? mail(role, op, args) : freight(role, op, args)
}
console.log(JSON.stringify(await command()))
