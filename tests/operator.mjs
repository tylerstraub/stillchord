// Loopback only. Use with tests/fixture.jsonc in a disposable rehearsal.
// Usage: node tests/operator.mjs 101 < one-operation.json
import { readFileSync } from 'node:fs'
const origin = 'http://127.0.0.1:8894'
const id = process.argv[2]
if (!['101', '202', '303'].includes(id))
  throw Error('Choose fixture 101, 202 or 303')
const input = readFileSync(0, 'utf8').trim()
const body = input ? JSON.parse(input) : null
const start = await fetch(origin + '/auth/login', { redirect: 'manual' })
const state = new URL(start.headers.get('location')).searchParams.get('state')
const res = await fetch(
  origin + '/auth/callback?code=' + id + '&state=' + state,
  { headers: { Cookie: '__Host-flow=' + state }, redirect: 'manual' },
)
if (res.status !== 302) throw Error('Local fixture unavailable')
const headers = {
  Cookie: res.headers.get('set-cookie').split(';')[0],
  Origin: origin,
  'Content-Type': 'application/json',
}
const call = (body) =>
  fetch(origin + '/api', {
    method: body ? 'POST' : 'GET',
    body: body ? JSON.stringify(body) : undefined,
    headers,
    redirect: 'error',
  })
try {
  const result = await call(body)
  if (!result.ok) process.exitCode = 1
  console.log(JSON.stringify(await result.json()))
} finally {
  await call({ op: 'logout' })
}
