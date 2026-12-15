import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { gatewayModules, managedWorker } from '../miniflare.mjs'
export function gateway() {
  return new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      cf: false,
      logRequests: false,
      workers: [
        {
          name: 'lab',
          ...managedWorker('tools/lab/worker.js', gatewayModules),
          durableObjects: { OPS: { className: 'Operations', useSQLite: true } },
          bindings: {
            DISCORD_CLIENT_ID: 'local',
            DISCORD_CLIENT_SECRET: 'local',
            DISCORD_OWNER_ID: '101',
          },
          outboundService: () => new Response(null, { status: 403 }),
        },
      ],
    }),
  )
}
