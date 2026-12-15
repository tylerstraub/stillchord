#!/usr/bin/env node
import { parse, render, exitCode, help, version } from './client/cli.mjs'
import { resolve } from 'node:path'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'

async function secret() {
  const tty = !!process.stdin.isTTY
  if (tty)
    process.stderr.write(
      'Confirm gateway before pasting private connection code: ',
    )
  const silent = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const reader = createInterface({
    input: process.stdin,
    output: silent,
    terminal: tty,
    historySize: 0,
  })
  try {
    for await (const line of reader) return line
  } finally {
    reader.close()
    if (tty) process.stderr.write('\n')
  }
  return ''
}
const argv = process.argv.slice(2)
let op = 'cli',
  json = argv.includes('--json')
function print(value) {
  if (!value) return
  process.exitCode = exitCode(value)
  const launcher =
    resolve(process.argv[1]) === resolve('stillchord.mjs')
      ? undefined
      : ['stillchord']
  console.log(render(value, json, launcher))
}
try {
  const parsed = parse(argv)
  op = parsed.op
  const args = parsed.args
  json = args.json ?? false
  if (op === 'help') {
    const text = help(args.command)
    if (json) print({ v: 1, ok: true, op, data: { text } })
    else console.log(text)
  } else if (op === 'version') {
    if (json) print({ v: 1, ok: true, op, data: version })
    else
      console.log(`stillchord · wire ${version.wire} · local ${version.local}`)
  } else {
    const sdk = await import('./client/sdk.mjs')
    if (op === 'pair') print(await sdk.pair(await secret()))
    else if (op === 'run') {
      const radio = await sdk.open({ as: args.as, serveLocal: true })
      const shutdown = async () => {
        await radio.close()
      }
      process.once('SIGINT', shutdown)
      process.once('SIGTERM', shutdown)
      print({
        v: 1,
        ok: true,
        op,
        data: { character: radio.id, running: true },
      })
    } else
      print(
        await sdk.request(op, args, async (event) => {
          if (!process.stdout.write(render(event, json) + '\n'))
            await once(process.stdout, 'drain')
        }),
      )
  }
} catch (e) {
  const { errorResult } = await import('./client/ipc.mjs')
  print(errorResult(op, e))
}
