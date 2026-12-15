export { Operations } from './operations.js'
import consolePage from './console.html'
import session from './session.txt'
import consoleCode from './console.txt'
import traffic from './traffic.txt'
import commands from './commands.txt'
import orbit from './orbit.svg'
import manifest from './manifest.webmanifest'
import install from './install.txt'
import offline from './offline.txt'
import icon192 from './icon-192.png'
import icon512 from './icon-512.png'
import maskable from './maskable-512.png'
import touch from './apple-180.png'
import home from './index.html'
import guide from '../start.md'
import clients from '../docs/clients.md'
import development from '../docs/development.md'
import agentGuide from '../managed/README.md'
import spec from '../SPEC.md'
import skill from '../skills/stillchord/SKILL.md'
import queries from '../skills/stillchord/references/queries.md'
import recovery from '../skills/stillchord/references/recovery.md'

const guides = new Map([
  ['/start.md', guide],
  ['/docs/clients.md', clients],
  ['/docs/development.md', development],
  ['/managed/README.md', agentGuide],
  ['/SPEC.md', spec],
  ['/skills/stillchord/SKILL.md', skill],
  ['/skills/stillchord/references/queries.md', queries],
  ['/skills/stillchord/references/recovery.md', recovery],
])

const client = [session, consoleCode, traffic, commands].join('\n')

const appAssets = new Map([
  ['/manifest.webmanifest', [manifest, 'application/manifest+json']],
  ['/install.js', [install, 'text/javascript;charset=utf-8']],
  ['/sw.js', [offline, 'text/javascript;charset=utf-8']],
  ['/icon-192.png', [icon192, 'image/png']],
  ['/icon-512.png', [icon512, 'image/png']],
  ['/maskable-512.png', [maskable, 'image/png']],
  ['/apple-180.png', [touch, 'image/png']],
])

const deny = (status) => new Response(null, { status })
export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (appAssets.has(url.pathname)) {
      if (url.search || !['GET', 'HEAD'].includes(req.method)) return deny(400)
      const [body, type] = appAssets.get(url.pathname)
      return new Response(req.method === 'HEAD' ? null : body, {
        headers: {
          'Content-Type': type,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy':
            "default-src 'none'; connect-src 'self'; frame-ancestors 'none'",
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    if (
      ['/app', '/console.js'].includes(url.pathname) &&
      !url.search &&
      ['GET', 'HEAD'].includes(req.method)
    ) {
      const page = url.pathname === '/app'
      return new Response(
        req.method === 'HEAD' ? null : page ? consolePage : client,
        {
          headers: {
            'Content-Type': page
              ? 'text/html;charset=utf-8'
              : 'text/javascript;charset=utf-8',
            'Cache-Control': 'no-store',
            'Referrer-Policy': 'no-referrer',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy':
              "default-src 'none'; manifest-src 'self'; worker-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          },
        },
      )
    }
    if (
      ['/agent', '/api', '/events', '/auth/login', '/auth/callback'].includes(
        url.pathname,
      )
    ) {
      if (url.search && url.pathname !== '/auth/callback') return deny(400)
      return env.OPS.getByName('community').fetch(req)
    }
    const head = req.method === 'HEAD'
    if ((!head && req.method !== 'GET') || url.search) return deny(400)
    if (
      url.pathname === '/' ||
      guides.has(url.pathname) ||
      url.pathname === '/orbit.svg'
    ) {
      const html = url.pathname === '/'
      const art = url.pathname === '/orbit.svg'
      // Keep a fork's onboarding prompt on its own domain. The WSS
      // origin is still chosen explicitly by each operator.
      const domain = url.hostname
      const page = html ? home : art ? orbit : guides.get(url.pathname)
      const body =
        /^[a-z0-9.-]+$/.test(domain) && url.protocol === 'https:'
          ? page
              .replaceAll(
                'https://stillchord.trade/start.md',
                url.origin + '/start.md',
              )
              .replaceAll('https://stillchord.trade/app', url.origin + '/app')
              .replaceAll('wss://stillchord.trade', 'wss://' + url.host)
          : page
      return new Response(head ? null : body, {
        headers: {
          'Content-Type': html
            ? 'text/html; charset=utf-8'
            : art
              ? 'image/svg+xml'
              : 'text/plain; charset=utf-8',
          'Cache-Control': 'no-store',
          'Content-Security-Policy':
            "default-src 'none'; manifest-src 'self'; worker-src 'self'; img-src 'self'; script-src 'self' 'sha256-7s4E3BIJMCXiaqxYOKbjntSnIdF2aWS1iFUAsqhEZus='; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        },
      })
    }
    return deny(404)
  },
}
