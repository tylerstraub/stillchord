import { Miniflare, convertV4MiniflareOptions } from 'miniflare'
import { randomBytes, createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

function gateway(root) {
  const config = JSON.parse(readFileSync('wrangler.jsonc'))
  const key = randomBytes(32).toString('base64url')
  writeFileSync(root + '/access.key', key, { flag: 'wx', mode: 0o600 })
  const sqlite = config.migrations.flatMap((m) => m.new_sqlite_classes)
  return new Miniflare(
    convertV4MiniflareOptions({
      host: '127.0.0.1',
      port: 0,
      cf: false,
      logRequests: false,
      workers: [
        {
          name: 'lab',
          compatibilityDate: config.compatibility_date,
          compatibilityFlags: config.compatibility_flags,
          modules: [
            'tools/lab/worker.js',
            config.main,
            'relay/operations.js',
            'relay/history.js',
            'relay/limits.js',
            'relay/index.html',
            'relay/console.html',
            'relay/console.txt',
            'relay/traffic.txt',
            'relay/commands.txt',
            'relay/orbit.svg',
            'relay/manifest.webmanifest',
            'relay/install.txt',
            'relay/offline.txt',
            'relay/icon-192.png',
            'relay/icon-512.png',
            'relay/maskable-512.png',
            'relay/apple-180.png',
            'start.md',
          ].map((path) => ({
            path,
            type: path.endsWith('.js')
              ? 'ESModule'
              : path.endsWith('.png')
                ? 'Data'
                : 'Text',
          })),
          durableObjects: Object.fromEntries(
            config.durable_objects.bindings.map(({ name, class_name }) => [
              name,
              {
                className: class_name,
                useSQLite: sqlite.includes(class_name),
              },
            ]),
          ),
          bindings: {
            ACCESS_HASH: createHash('sha256').update(key).digest('base64'),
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

if (!process.send) throw Error('Start with npm run lab')
const mf = gateway(process.argv[2])
try {
  const disconnected = new Promise((resolve) =>
    process.once('disconnect', resolve),
  )
  const { origin } = await mf.ready
  if (process.connected) process.send(origin)
  await disconnected
} finally {
  await mf.dispose()
}
