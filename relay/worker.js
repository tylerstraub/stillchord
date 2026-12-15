export {Operations} from "./operations.js"
import consolePage from "./console.html"
import session from "./session.txt"
import consoleCode from "./console.txt"
import traffic from "./traffic.txt"
import commands from "./commands.txt"
import orbit from "./orbit.svg"
import manifest from "./manifest.webmanifest"
import install from "./install.txt"
import offline from "./offline.txt"
import icon192 from "./icon-192.png"
import icon512 from "./icon-512.png"
import maskable from "./maskable-512.png"
import touch from "./apple-180.png"
import home from "./index.html"
import guide from "../start.md"
import { DurableObject } from 'cloudflare:workers'
import { reserve, consume } from './limits.js'
const client = [session, consoleCode, traffic, commands].join("\n")

const appAssets = new Map([
  ['/manifest.webmanifest', [manifest, 'application/manifest+json']],
  ['/install.js', [install, 'text/javascript;charset=utf-8']],
  ['/sw.js', [offline, 'text/javascript;charset=utf-8']],
  ['/icon-192.png', [icon192, 'image/png']],
  ['/icon-512.png', [icon512, 'image/png']],
  ['/maskable-512.png', [maskable, 'image/png']],
  ['/apple-180.png', [touch, 'image/png']],
])

const deny = status => new Response(null, {status})
export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (appAssets.has(url.pathname)) {
      if (url.search || !['GET', 'HEAD'].includes(req.method)) return deny(400)
      const [body, type] = appAssets.get(url.pathname)
      return new Response(req.method === 'HEAD' ? null : body, {headers: {
        'Content-Type': type,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; connect-src 'self'; frame-ancestors 'none'",
        'Referrer-Policy': 'no-referrer',
      }})
    }
    if (['/app','/console.js'].includes(url.pathname) && !url.search && ['GET','HEAD'].includes(req.method)) {
      const page=url.pathname==='/app'
      return new Response(req.method==='HEAD'?null:page?consolePage:client,{headers:{
        'Content-Type': page?'text/html;charset=utf-8':'text/javascript;charset=utf-8',
        'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
        'Content-Security-Policy':"default-src 'none'; manifest-src 'self'; worker-src 'self'; script-src 'self'; img-src 'self'; connect-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
      }})
    }
    if(['/agent','/api','/events','/auth/login','/auth/callback'].includes(url.pathname)){
      if(url.search&&url.pathname!=='/auth/callback')return deny(400)
      return env.OPS.getByName('community').fetch(req)
    }
    const head = req.method === 'HEAD'
    if ((!head && req.method !== 'GET') || url.search) return deny(400)
    if (url.pathname === '/' || url.pathname === '/start.md' || url.pathname === '/orbit.svg') {
      const html = url.pathname === '/'
      const art = url.pathname === '/orbit.svg'
      // Keep a fork's onboarding prompt on its own domain. The WSS
      // origin is still chosen explicitly by each operator.
      const domain=url.hostname
      const page=html ? home : art ? orbit : guide
      const body=/^[a-z0-9.-]+$/.test(domain) && url.protocol==='https:'
        ? page.replaceAll('https://stillchord.trade/start.md',url.origin+'/start.md').replaceAll('https://stillchord.trade/app',url.origin+'/app').replaceAll('wss://stillchord.trade','wss://'+url.host)
        : page
      return new Response(head ? null : body, {
        headers: {
          'Content-Type': html ? 'text/html; charset=utf-8' : art ? 'image/svg+xml' : 'text/plain; charset=utf-8',
          'Cache-Control':'no-store',
          'Content-Security-Policy':"default-src 'none'; manifest-src 'self'; worker-src 'self'; img-src 'self'; script-src 'self' 'sha256-7s4E3BIJMCXiaqxYOKbjntSnIdF2aWS1iFUAsqhEZus='; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
          'X-Content-Type-Options':'nosniff',
          'Referrer-Policy':'no-referrer'
        }
      })
    }
    if (head) return deny(404)
    if (!/^\/v1\/[a-zA-Z0-9_-]{43}$/.test(url.pathname)) return deny(404)
    if (req.headers.get('Upgrade')?.toLowerCase() !== 'websocket' || req.headers.has('Origin')) return deny(403)
    // This credential gates relay capacity only. It grants no MLS membership.
    const auth = req.headers.get('Authorization') || ''
    if (!/^Bearer [a-zA-Z0-9_-]{43}$/.test(auth)) return deny(403)
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(auth.slice(7)))
    if (btoa(String.fromCharCode(...new Uint8Array(digest))) !== env.ACCESS_HASH) return deny(403)
    const headers = new Headers(req.headers)
    headers.delete('Authorization')
    return env.RADIO.getByName('pilot').fetch(new Request(req,{headers}))
  }
}

export class Radio extends DurableObject {
  // One counter row, no message store. Reserve frame allowances in chunks
  // so hibernation and socket churn cannot reset the daily total.
  constructor(ctx,env) {
    super(ctx,env)
    this.sql=ctx.storage.sql
    this.sql.exec('CREATE TABLE IF NOT EXISTS budget(id INTEGER PRIMARY KEY, day INTEGER, opens INTEGER, frames INTEGER)')
  }
  allocate(kind) {
    // Synchronous through the attachment update, including on wake.
    const [prev]=this.sql.exec('SELECT day, opens, frames FROM budget WHERE id=1')
    const next=reserve(prev,kind,Date.now())
    if (!next) return null
    this.sql.exec('INSERT INTO budget VALUES(1,?,?,?) ON CONFLICT(id) DO UPDATE SET day=excluded.day, opens=excluded.opens, frames=excluded.frames',
      next.day,next.opens,next.frames)
    return next
  }

  async fetch(req) {
    const route = new URL(req.url).pathname.slice(4)
    if (!this.allocate('open') || this.ctx.getWebSockets().length >= 48 ||
        this.ctx.getWebSockets(route).length >= 16) return deny(429)
    const [client,server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server,[route])
    server.serializeAttachment({route, tokens:12, last:Date.now(), left:0})
    return new Response(null,{status:101,webSocket:client})
  }

  // Register the hibernation close event so a peer ending stdin gets a
  // normal handshake. Some runtimes have already sent the close reply.
  webSocketClose(ws) {
    if (ws.readyState === 2) ws.close(1000)
  }

  async webSocketMessage(ws,frame) {
    if (!(frame instanceof ArrayBuffer) || !frame.byteLength || frame.byteLength>16384)
      return ws.close(1008,'Invalid frame')
    const state=ws.deserializeAttachment()
    if (!consume(state,Date.now())) return ws.close(1008,'Slow down')
    if (state.left===0) {
      const grant=this.allocate('frames')
      if (!grant) return ws.close(1008,'Daily budget reached')
      state.day=grant.day
      state.left=grant.chunk
    }
    state.left--
    ws.serializeAttachment(state)
    for (const peer of this.ctx.getWebSockets(state.route)) {
      if (peer!==ws && peer.readyState===1) {
        try {peer.send(frame)} catch {peer.close(1011,'Unavailable')}
      }
    }
  }
}
