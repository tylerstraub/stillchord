import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import assert from 'node:assert/strict'
const daily = Number(process.argv[2] || 2000)
const size = Number(process.argv[3] || 2048)
assert.ok(
  Number.isInteger(daily) && daily > 0 && daily <= 2000,
  '1..2000 daily messages',
)
assert.ok(
  Number.isInteger(size) && size > 0 && size <= 16384,
  '1..16384 frame bytes',
)
const mf = new Miniflare(
  convertV4MiniflareOptions({
    host: '127.0.0.1',
    workers: [
      {
        name: 'usage',
        modules: [
          'tests/usage-worker.js',
          'relay/operations.js',
          'relay/history.js',
          'relay/limits.js',
        ].map((path) => ({ type: 'ESModule', path })),
        compatibilityDate: '2026-12-01',
        durableObjects: { TEST: { className: 'Usage', useSQLite: true } },
      },
    ],
  }),
)
let peak = 0
async function step(op, stats, options = {}) {
  const res = await mf.dispatchFetch('http://localhost/', {
    method: 'POST',
    body: JSON.stringify({ op, daily, size, ...options }),
  })
  if (!res.ok) throw Error('Local sizing failed: ' + res.status)
  const sample = await res.json()
  for (const key of ['read', 'written', 'pages'])
    stats[key] = (stats[key] || 0) + (sample[key] || 0)
  peak = Math.max(peak, sample.bytes)
  return sample
}
try {
  const append = {},
    replay = {},
    prune = {}
  const total = daily * 8
  for (let offset = 0; offset < total; offset += 100) {
    const count = Math.min(100, total - offset)
    const res = await step('append', append, { offset, count })
    assert.equal(res.rows, offset + count)
  }
  let after = 0
  while (after < total) ({ after } = await step('replay', replay, { after }))
  let rows = total
  while (rows > total - daily) {
    const res = await step('prune', prune)
    assert.ok(res.rows < rows)
    rows = res.rows
  }
  assert.equal(rows, total - daily)
  assert.ok(
    replay.read <= total + 3 * replay.pages,
    'Replay over-read its page budget',
  )
  assert.ok(peak < 500000000, 'Storage target exceeded')
  assert.ok(
    append.written / 8 + prune.written < 25000,
    'SQL write target exceeded',
  )
  console.log(
    JSON.stringify({
      daily,
      size,
      peak,
      append,
      replay,
      prune,
      steadySqlWrites: append.written / 8 + prune.written,
    }),
  )
} finally {
  await mf.dispose()
}
