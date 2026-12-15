import assert from 'node:assert/strict'
import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { managedWorker } from '../tools/miniflare.mjs'

const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    workers: [{ name: 'refresh', ...managedWorker('tests/refresh-worker.js') }],
  }),
)
try {
  const response = await mf.dispatchFetch('http://localhost/')
  assert.ok(response.ok)
  const { full, scoped, changed, expired } = await response.json()
  // One attachment per socket. Each roster reads each identity twice
  // (filter and projection), plus one read for the moderator's job.
  for (const sample of [full, scoped, changed, expired]) {
    assert.ok(sample.reads <= 24, 'Repeated socket scan')
    assert.ok(
      sample.rosterReads <= 4 * 16 * 2 + 1,
      'Repeated roster projection',
    )
  }
  assert.deepEqual(changed.jobs, Array(16).fill(null).with(0, 'pilot4'))
  assert.equal(expired.tabs[0], null)
  assert.equal(expired.radios[15], null)
  assert.equal(full.radios.length, 16)
  assert.deepEqual(full.tabs, Array(8).fill('refresh'))
  assert.deepEqual(scoped.tabs, Array(8).fill(null))
  assert.deepEqual(changed.tabs, full.tabs.with(1, null))
  for (let i = 0; i < 16; i++) {
    const owner = i % 4
    const expected = [0, 1, 2, 3].map((room) =>
      owner === room || owner === (room + 1) % 4
        ? ['room' + room + 'owner' + owner]
        : [],
    )
    assert.deepEqual(full.radios[i], expected)
    assert.deepEqual(scoped.radios[i], owner === 0 ? expected : null)
    // Only pilot4 is being removed. Other characters of owner0 retain
    // access. Owner1 lost the session for room0 alone.
    if (i === 4 || owner === 1) expected[0] = []
    assert.deepEqual(changed.radios[i], expected)
    if (owner === 0) expected[0] = []
    if (i !== 15) assert.deepEqual(expired.radios[i], expected)
    assert.deepEqual(full.roster[i], ['pilot' + i, true])
    assert.deepEqual(expired.roster[i], ['pilot' + i, i < 14])
  }
  console.log('PASS viewer routing and attachment reads', {
    full: full.reads,
    scoped: scoped.reads,
    changed: changed.reads,
  })
} finally {
  await mf.dispose()
}
