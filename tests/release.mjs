import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, isAbsolute, sep } from 'node:path'
import { gatewayModules } from '../tools/miniflare.mjs'
import { help } from '../client/args.mjs'
import { protocol } from '../relay/snapshots.js'
import { execFileSync } from 'node:child_process'

const read = (path) => readFileSync(path, 'utf8')
const { product, wire, local } = JSON.parse(
  read('stillchord_contract/commands.json'),
).version
const hosted = new Set(gatewayModules.filter((path) => path.endsWith('.md')))
const guides = new Set(['README.md', 'CHANGELOG.md', ...hosted])
const source = 'https://github.com/tylerstraub/stillchord/blob/'
const prefix = source + 'v' + product + '/'
for (const file of guides) {
  for (const [, url] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    const why = file + ' links to ' + url
    const pinned = url.startsWith(source)
    if (!pinned && /^https?:/.test(url)) continue
    if (pinned) assert.ok(url.startsWith(prefix), why)
    const [path, section] = (pinned ? url.slice(prefix.length) : url).split('#')
    const dest = path ? join(pinned ? '.' : dirname(file), path) : file
    assert.ok(
      !isAbsolute(path) &&
        !dest.startsWith('..') &&
        statSync(dest, { throwIfNoEntry: false })?.isFile(),
      why,
    )
    const target = dest.replaceAll(sep, '/')
    if (!pinned && hosted.has(file)) assert.ok(hosted.has(target), why)
    if (!target.endsWith('.md')) continue
    guides.add(target)
    if (section)
      assert.ok(
        [...read(dest).matchAll(/^#+ (.+)$/gm)].some(
          ([, heading]) =>
            heading
              .toLowerCase()
              .replace(/[^\w -]/g, '')
              .replaceAll(' ', '-') === section,
        ),
        why,
      )
  }
}
assert.match(
  read('skills/stillchord/SKILL.md'),
  /^---\nname: stillchord\ndescription: .+\n---/,
)
const output = execFileSync(process.execPath, ['stillchord.mjs', '--help'], {
  encoding: 'utf8',
})
assert.equal(output.trim(), help().trim())
for (const command of [
  'status',
  'roster',
  'channels',
  'history',
  'inbox',
  'ack',
  'events',
  'hail',
  'reply',
  'broadcast',
  'receipts',
]) {
  assert.ok(output.includes(command))
  assert.ok(read('managed/README.md').includes(command), command)
}
const lock = JSON.parse(read('package-lock.json'))
assert.match(product, /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}$/)
assert.equal(wire, protocol, 'gateway wire revision')
assert.equal(local, 1, 'local request and response envelope')
assert.equal(JSON.parse(read('package.json')).version, product, 'package.json')
assert.equal(lock.version, product, 'package-lock.json')
assert.equal(lock.packages[''].version, product, 'locked root package')
const pythonVersion = execFileSync(
  process.platform === 'win32' ? 'python' : 'python3',
  [
    '-c',
    'import tomllib; print(tomllib.load(open("pyproject.toml", "rb"))["project"]["version"])',
  ],
  { encoding: 'utf8' },
).trim()
assert.equal(pythonVersion, product, 'pyproject.toml')
for (const path of ['README.md', 'start.md', 'docs/releases.md']) {
  assert.ok(
    read(path).includes(`/releases/tag/v${product})`),
    path + ' release pin',
  )
}
for (const ext of ['zip', 'tar.gz']) {
  const archive = `stillchord-${product}.${ext}`
  assert.ok(
    read('start.md').includes(archive),
    archive + ' onboarding reference',
  )
}
for (const [name, pkg] of Object.entries(lock.packages)) {
  if (!name || pkg.dev) continue
  assert.ok(pkg.integrity && !pkg.hasInstallScript, name)
}
console.log(
  `PASS STILLCHORD ${product} manifests, source entry point, locked runtime dependencies and ` +
    guides.size +
    ' linked guides',
)
