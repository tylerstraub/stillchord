// Only loaded by the local Miniflare runner. Never bundle this entry for deploy.
import gateway, { Operations as Community } from '../../relay/worker.js'
export { Radio } from '../../relay/worker.js'

export class Operations extends Community {
  async discord(code, redirect) {
    if (
      new URL(redirect).hostname !== '127.0.0.1' ||
      !/^1(?:0[1-9]|[1-5]\d|6[0-4])$/.test(code)
    )
      throw Error()
    return { id: code, username: 'Pilot' + code }
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (url.hostname !== '127.0.0.1') return new Response(null, { status: 403 })
    const response = await gateway.fetch(req, env)
    if (url.pathname === '/auth/login' && response.status === 302) {
      // Keep the actual flow cookie, state check and session creation.
      const state = new URL(response.headers.get('location')).searchParams.get(
        'state',
      )
      const headers = new Headers(response.headers)
      headers.delete('location')
      headers.set('Content-Type', 'text/html;charset=utf-8')
      headers.set(
        'Content-Security-Policy',
        "default-src 'none'; frame-ancestors 'none'; form-action 'self'",
      )
      return new Response(
        `<!doctype html><title>Local STILLCHORD</title>
        <h1>Local simulation only</h1><form action="/auth/callback">
        <input type="hidden" name="state" value="${state}">
        <label>Operator number (101 owns the gateway)
        <input type="number" required min="101" max="164" name="code" value="101"></label>
        <button>Sign in locally</button></form>`,
        { headers },
      )
    }
    if (
      ['/', '/start.md', '/console.js'].includes(url.pathname) &&
      req.method === 'GET' &&
      response.ok
    ) {
      const body = (await response.text())
        .replaceAll('https://stillchord.trade', url.origin)
        .replaceAll('wss://stillchord.trade', 'ws://' + url.host)
        .replaceAll(
          'Invitation required · Discord identity only',
          'Local test operators 101–164',
        )
        .replaceAll('Continue with Discord ↗', 'Local simulation · sign in')
      return new Response(body, { headers: response.headers })
    }
    return response
  },
}
