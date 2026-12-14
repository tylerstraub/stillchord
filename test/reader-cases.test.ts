import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { agent, inbox, ReadOnlyNoticeClient, type NoticeSource } from '../src/index.js'

test('published reader cases match both SDK views', async () => {
  const data = JSON.parse(readFileSync('examples/reader-cases.json', 'utf8'))
  const fixture = JSON.parse(readFileSync('examples/' + data.fixture, 'utf8'))
  let time = data.now_ms
  let snapshot: Awaited<ReturnType<NoticeSource['current']>>
  const source = { current: async () => snapshot }
  const rider = new ReadOnlyNoticeClient(source, () => time)
  const pilot = new ReadOnlyNoticeClient(source, () => time)
  for (const step of data.cases) {
    time = step.now_ms ?? data.now_ms
    const record = { ...fixture, ...step.record_patch }
    snapshot = step.withdrawn ? undefined : { controller: step.controller ?? data.controller, record }
    const expected = { ...data.expected_agent, ...step.agent_patch, alert: step.alert }
    assert.deepEqual(await agent(pilot, data.scope), step.absent ? undefined : expected, step.name)
    assert.deepEqual(await inbox(rider, data.scope), step.absent ? undefined : {
      assembly: expected.assembly, alert: step.alert, services: expected.services,
      expires_ms: expected.expires_ms, text: record.title + '\n' + record.body
    }, step.name)
  }
})
