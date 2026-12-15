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
      'relay/operations.js',
      'relay/directory.js',
      'relay/radio.js',
      'relay/snapshots.js',
      'relay/history.js',
      'relay/limits.js',
      ...extra,
    ].map((path) => ({
      path,
      type: path.endsWith('.js')
        ? 'ESModule'
        : path.endsWith('.png')
          ? 'Data'
          : 'Text',
    })),
  }
}
