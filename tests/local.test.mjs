import { PassThrough } from 'node:stream'
import { readConnectionCode } from '../client/connection-code.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decode } from '../client/json.mjs'
import { choose, journal, root, lock } from '../client/store.mjs'
import { DatabaseSync } from 'node:sqlite'
import { subscribe } from '../client/events.mjs'
import { EventEmitter } from 'node:events'

test('nested duplicate keys and escaped duplicates are rejected', () => {
  for (const input of [
    '{"a":1,"a":2}',
    '[{"a":1,"\\u0061":2}]',
    '['.repeat(50) + ']'.repeat(50),
  ])
    assert.throws(() => decode(input))
  assert.equal(decode('{"x":"[]{}:","a":{"x":"x"}}').a.x, 'x')
})
test('explicit unknown or ambiguous identity never falls back', () => {
  const pairings = [
    { id: 'c1', name: 'Mira' },
    { id: 'c2', name: 'Mira' },
  ]
  assert.throws(() => choose(pairings, 'mira'))
  assert.throws(() => choose(pairings.slice(0, 1), 'missing'))
  assert.equal(choose(pairings, 'c1').id, 'c1')
})
test('private journal reopens, detects tampering and refuses a second writer', (t) => {
  const path = mkdtempSync(join(tmpdir(), 'sc-test-'))
  t.after(() => rmSync(path, { recursive: true, force: true, maxRetries: 5 }))
  const config = { id: 'tester', origin: 'ws://127.0.0.1', name: 'Mira' }
  const release = lock(path)
  assert.throws(() => lock(path), { code: 'busy' })
  release()
  const store = journal(path, config)
  const text = 'Synthetic survey report'
  store.commit((s) => s.messages.push({ text }))
  store.close()
  const file = join(path, 'radio.sqlite')
  assert.equal(readFileSync(file).includes(text), false)
  const reopened = journal(path, config)
  assert.equal(reopened.state().messages[0].text, text)
  reopened.close()
  const db = new DatabaseSync(file)
  db.exec('UPDATE records SET data=zeroblob(length(data)) WHERE id>0')
  db.close()
  assert.throws(() => journal(path, config))
  if (process.platform !== 'win32') {
    chmodSync(path, 0o755)
    assert.throws(() => root(path), { code: 'private_path' })
  }
})
test('subscription filters do not suppress health and resume checks admission', () => {
  const channels = { c: { id: 'c', profile: 'p', local: 2 } }
  const s = {
    id: 'me',
    eventKey: 'private-test',
    gateway: { state: 'connected' },
    messages: [],
    channels,
  }
  const bus = new EventEmitter(),
    events = []
  const stop = subscribe(s, bus, { attention: true }, (e) => events.push(e))
  bus.emit('event', { type: 'health', channel: 'c', state: 'stale' })
  assert.equal(events[1].state, 'stale')
  stop()
  channels.c.profile = 'q'
  assert.throws(
    () => subscribe(s, bus, { resume: events[0].resume }, () => {}),
    { code: 'history_lost' },
  )
})

import { errorResult } from '../client/ipc.mjs'
import { parse } from '../client/cli.mjs'
test('unexpected diagnostics stay private and option-shaped IDs round trip', () => {
  const failure = errorResult('pair', new Error('sensitive'))
  assert.equal(failure.error.code, 'internal')
  assert.doesNotMatch(JSON.stringify(failure), /sensitive/)
  const args = parse(['history', '--channel', 'Survey', '--reply-to=--ab']).args
  assert.equal(args.reply_to, '--ab')
})

test('private pairing feedback tracks paste, edits and submission without echo', async (t) => {
  const term = process.env.TERM
  t.after(() => {
    if (term === undefined) delete process.env.TERM
    else process.env.TERM = term
  })
  process.env.TERM = 'xterm'
  const input = new PassThrough()
  input.isTTY = true
  const output = []
  const feedback = { write: (line) => output.push(line) }
  const result = readConnectionCode(input, feedback)
  const code =
    'ws://127.0.0.1:9000|aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa|' + 'b'.repeat(72)
  assert.match(output.at(-1), /Waiting for paste/)
  input.write('wrong')
  assert.match(output.at(-1), /Ctrl\+U/)
  input.write('\x15')
  assert.match(output.at(-1), /Waiting for paste/)
  input.write(code.slice(0, -1))
  assert.match(output.at(-1), /incomplete/)
  input.write(code.slice(-1))
  assert.match(output.at(-1), /Code received/)
  input.write('\x7f')
  assert.match(output.at(-1), /incomplete/)
  input.write('b')
  input.write('\r')
  assert.equal(await result, code)
  assert.match(output.at(-1), /Press Enter/)
  assert.doesNotMatch(output.join(''), /wrong|127\.0|aaaa|bbbb/)
})

test('piped pairing input stays silent and unchanged', async () => {
  const input = new PassThrough()
  const result = readConnectionCode(input, {
    write: () => assert.fail('unexpected prompt'),
  })
  input.end('fictional-code\n')
  assert.equal(await result, 'fictional-code')
})

test('cancelling a private paste discards the line', async () => {
  const input = new PassThrough()
  input.isTTY = true
  const output = []
  const result = readConnectionCode(input, {
    write: (line) => output.push(line),
  })
  input.write('fictional')
  input.write('\x03')
  assert.equal(await result, null)
  assert.match(output.at(-1), /cancelled/)
  assert.doesNotMatch(output.join(''), /fictional/)
})
