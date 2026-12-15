// Public SDK import through package exports. Two real radios own the journals.
import assert from 'node:assert/strict'
import { Radio, RadioError } from 'stillchord'
import { launch, until } from '../tools/lab.mjs'

const lab = await launch(3)
const [first, second, third] = lab.pilots
const survey = lab.channel
const a = new Radio({ character: first.id, home: first.home })
const b = new Radio({
  character: second.id,
  home: second.home,
  consumer: 'planner',
})
const c = new Radio({ character: third.id, home: third.home })
const isFailure = (code) => (error) =>
  error instanceof RadioError &&
  error.code === code &&
  error.response.error.code === code &&
  error.response.ok === false

try {
  assert.equal((await b.status()).data.running, true)
  assert.equal((await b.channels()).items[0].id, survey)
  assert.equal([...(await b.roster('Survey'))].length, 3)
  assert.equal(b.character, second.id)
  assert.equal(b.consumer, 'planner')
  assert.throws(
    () => new Radio({ home: first.home, character: 'missing' }),
    isFailure('unknown_character'),
  )
  const invalid = await b.request('receipt', { operation_id: 'missing' })
  assert.equal(invalid.error.code, 'not_found')
  await assert.rejects(b.receipt('missing'), isFailure('not_found'))
  await assert.rejects(
    b.history(survey, { limit: 0 }),
    isFailure('invalid_arguments'),
  )
  await assert.rejects(
    b.events({ resume: 'bad' }).next(),
    isFailure('invalid_cursor'),
  )

  const cancel = new AbortController()
  const source = b.events(
    { channel: survey, hails: true, attention: true },
    { signal: cancel.signal },
  )
  const initial = (await source.next()).value
  assert.equal(initial.type, 'snapshot')

  // Pause the reader while publishing. Each next() pulls one complete
  // notification. A second pending read must fail without buffering.
  const sent = []
  for (let i = 0; i < 3; i++) {
    const result = await a.hail(
      survey,
      [b.character, c.character],
      'Survey ' + i,
      { operation_id: 'check-' + i, attention: true },
    )
    assert.equal(result.data.status, 'accepted')
    sent.push(result.data.id)
  }
  for (const id of sent) {
    const { value } = await source.next()
    assert.equal(value.id, id)
    assert.equal(value.text, undefined)
  }
  const waiting = source.next()
  await assert.rejects(source.next(), isFailure('busy'))
  cancel.abort()
  assert.equal((await waiting).done, true)

  const replay = b.events({ resume: initial.resume })
  assert.equal((await replay.next()).value.type, 'snapshot')
  for await (const event of replay) {
    assert.equal(event.id, sent[0])
    assert.ok(event.replayed)
    break
  }
  assert.equal((await replay.next()).done, true)
  const idle = b.events()
  await idle.next()
  const pending = idle.next()
  await idle.return()
  assert.equal((await pending).done, true)

  const page = await b.inbox({ hails: true, limit: 2 })
  assert.equal(page.coverage.state, 'ready')
  assert.deepEqual(
    [...page].map((m) => m.id),
    sent.slice(0, 2),
  )
  assert.equal(page.page.stop, 'limit')
  assert.equal(page.response.consumer, 'planner')
  const end = await b.inbox({ cursor: page.page.next })
  assert.deepEqual(
    end.items.map((m) => m.id),
    sent.slice(2),
  )
  assert.equal(end.page.next, null)
  assert.equal((await b.message(survey, sent[0])).items[0].text, 'Survey 0')
  const sample = await b.history(survey, { limit: 1 })
  const continued = await b.history({ cursor: sample.page.next })
  assert.equal(continued.length, 1)
  assert.equal(continued.items[0].id, sent[1])
  const roster = await a.roster(survey, { limit: 2 })
  assert.equal((await a.roster({ cursor: roster.page.next })).length, 1)
  await b.ack(survey, { message: sent[1] })
  assert.equal((await b.inbox()).items.length, 2)
  assert.equal((await b.inbox({ consumer: 'separate' })).items.length, 3)
  const reply = await b.reply(survey, sent[0], 'Confirmed')
  await until(
    async () => (await c.inbox({ reply_to: sent[0] })).items.length === 1,
  )
  assert.equal(
    (await c.history(survey, { reply_to: sent[0] })).items[0].id,
    reply.data.id,
  )
  await b.reply(survey, sent[1], 'Sending to one recipient', {
    to: a.character,
  })
  await until(
    async () => (await a.inbox({ reply_to: sent[1] })).items.length === 1,
  )
  assert.equal((await c.inbox({ reply_to: sent[1] })).items.length, 0)
  await a.broadcast(survey, 'Survey closed')
  assert.equal((await a.receipt('check-0')).data.id, sent[0])
  assert.equal((await a.receipts()).items.length, 4)
  await a.setStatus('On station', { channel: survey, ttl: 60 })
  assert.equal(
    (await b.roster(survey)).items.find((m) => m.id === first.id).status.text,
    'On station',
  )
  await a.clearStatus({ all: true })
  assert.equal(
    (await b.roster(survey)).items.find((m) => m.id === first.id).status,
    null,
  )
  await third.radio.close()
  await assert.rejects(c.request('status'), isFailure('not_running'))
  console.log(
    'PASS JS connected SDK, page metadata, raw errors, cancellation, backpressure, replay and mutations',
  )
} finally {
  await lab.close()
}
