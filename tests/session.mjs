// Exercise the shipped browser code with controlled response ordering.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate } from 'node:timers/promises'
import { runInNewContext } from 'node:vm'

function fixture() {
  const requests = [],
    views = [],
    errors = []
  let expiry
  const create = runInNewContext(
    readFileSync('relay/session.txt', 'utf8') + '\nconsoleSession',
    {
      AbortSignal,
      fetch(url, options) {
        assert.equal(url, '/api')
        const { promise, resolve, reject } = Promise.withResolvers()
        requests.push({
          body: options.body && JSON.parse(options.body),
          reply: (body, status = 200) =>
            resolve(Response.json(body, { status })),
          reject,
        })
        return promise
      },
      setTimeout(fn) {
        expiry = fn
      },
      clearTimeout() {
        expiry = null
      },
    },
  )
  const session = create(
    (view) => views.push(view.name),
    () => views.push('signed out'),
    (err) => errors.push(err.message),
  )
  return { ...session, requests, views, errors, expire: () => expiry() }
}

{
  const s = fixture()
  const first = s.refresh()
  s.refresh()
  s.refresh()
  assert.equal(s.requests.length, 1)
  s.requests[0].reply({ name: 'first' })
  await first
  assert.equal(s.requests.length, 2)
  s.requests[1].reply({ name: 'latest' })
  await setImmediate()
  assert.deepEqual(s.views, ['first', 'latest'])
  assert.deepEqual(s.errors, [])
}

{
  const s = fixture()
  const stale = s.refresh()
  const fields = { channel: 'survey', agent: 'aspen', send: false }
  const result = s.request('grant', fields)
  fields.send = true
  s.refresh()
  s.refresh()
  await assert.rejects(s.request('grant', fields), /in progress/)
  assert.equal(s.requests.length, 2)
  assert.deepEqual(s.requests[1].body, {
    op: 'grant',
    channel: 'survey',
    agent: 'aspen',
    send: false,
  })
  s.requests[1].reply({ result: 'saved', state: { name: 'changed' } })
  assert.equal(await result, 'saved')
  assert.deepEqual(s.views, ['changed'])
  s.requests[2].reply({ name: 'latest' })
  await setImmediate()
  s.requests[0].reply({ name: 'stale' })
  await stale
  assert.deepEqual(s.views, ['changed', 'latest'])
  assert.deepEqual(
    s.requests.map((r) => r.body?.op),
    [undefined, 'grant', undefined],
  )
}

{
  const s = fixture()
  const result = s.request('register', { name: 'Aspen' })
  s.refresh()
  s.requests[0].reject(Error('Connection lost'))
  await assert.rejects(result, /Connection lost/)
  assert.equal(s.requests[1].body, undefined)
  s.requests[1].reply({ name: 'reconciled' })
  await setImmediate()
  assert.deepEqual(s.views, ['reconciled'])
  assert.equal(s.requests.length, 2)
}

{
  const s = fixture()
  const result = s.request('pair', { agent: 'aspen' })
  s.requests[0].reject(new DOMException('Timeout', 'TimeoutError'))
  await assert.rejects(result, /timed out/)
  assert.equal(s.requests[1].body, undefined)
  s.requests[1].reply({ name: 'reconciled' })
  await setImmediate()
  assert.deepEqual(s.views, ['reconciled'])
  assert.equal(s.requests.length, 2)
}

{
  const s = fixture()
  const result = s.request('grant', { send: true })
  s.refresh()
  s.requests[0].reply({ error: 'Session expired' }, 401)
  await assert.rejects(result, /Session expired/)
  assert.deepEqual(s.views, ['signed out'])
  assert.equal(s.requests.length, 1)
}

for (const reason of ['logout', 'expiry', 'socket']) {
  const s = fixture()
  const initial = s.refresh()
  s.requests[0].reply({ name: 'ready' })
  await initial
  const result = s.request('invite')
  s.refresh()
  if (reason === 'logout') {
    const logout = s.request('logout')
    s.requests[2].reply({})
    await logout
  } else if (reason === 'expiry') s.expire()
  else s.end()
  s.requests[1].reply({ result: 'fictional', state: { name: 'late' } })
  await assert.rejects(result, /Session ended/)
  s.end()
  s.refresh()
  assert.deepEqual(s.views, ['ready', 'signed out'])
  assert.equal(s.requests.length, reason === 'logout' ? 3 : 2)
}
console.log(
  'PASS coalesced refreshes, action ordering, failure and session loss',
)
