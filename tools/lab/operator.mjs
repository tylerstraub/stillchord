export async function login(origin, id) {
  const start = await fetch(origin + '/auth/login', { redirect: 'error' })
  const flow = start.headers.get('set-cookie').split(';')[0]
  await start.body.cancel()
  const url = new URL('/auth/callback', origin)
  url.search = new URLSearchParams({ code: id, state: flow.split('=')[1] })
  const res = await fetch(url, {
    headers: { Cookie: flow },
    redirect: 'manual',
  })
  if (res.status !== 302) throw Error('Local login failed')
  const Cookie = res.headers.get('set-cookie').split(';')[0]
  return async (op, fields) => {
    const r = await fetch(origin + '/api', {
      headers: { Cookie, Origin: origin, 'Content-Type': 'application/json' },
      method: op ? 'POST' : 'GET',
      redirect: 'error',
      body: op ? JSON.stringify({ op, ...fields }) : undefined,
    })
    const data = await r.json()
    if (!r.ok) throw Error(data.error || 'Local operator action failed')
    return op ? data.result : data
  }
}
