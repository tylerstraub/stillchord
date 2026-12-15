// Local Workers exercise the same managed gateway code. Miniflare
// needs an explicit module list with the entrypoint first.
import { readFileSync } from 'node:fs'

export const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'))

export function managedWorker(entry, extra = []) {
  return {
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    modules: [
      entry,
      'client/json.mjs',
      'relay/operations.js',
      'relay/directory.js',
      'relay/radio.js',
      'relay/snapshots.js',
      'relay/history.js',
      'relay/limits.js',
      ...extra,
    ].map((path) => ({
      path,
      type: /\.m?js$/.test(path)
        ? 'ESModule'
        : path.endsWith('.png')
          ? 'Data'
          : 'Text',
    })),
  }
}

// Full same-origin gateway graph, shared by the network fixture and local lab.
export const gatewayModules = [
  config.main,
  'relay/index.html',
  'relay/console.html',
  'relay/session.txt',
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
  'docs/clients.md',
  'docs/development.md',
  'managed/README.md',
  'SPEC.md',
  'skills/stillchord/SKILL.md',
  'skills/stillchord/references/queries.md',
  'skills/stillchord/references/recovery.md',
]
