import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join, isAbsolute, sep } from 'node:path'
import { gatewayModules } from '../tools/miniflare.mjs'
import { help } from '../client/args.mjs'
import { protocol } from '../relay/snapshots.js'
import { execFileSync } from 'node:child_process'

const read = (path) => readFileSync(path, 'utf8')
const guides = new Set([
  'README.md',
  'CHANGELOG.md',
  'start.md',
  'skills/stillchord/SKILL.md',
])
for (const file of guides) {
  for (const [, url] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^https?:/.test(url)) continue
    const [path, section] = url.split('#')
    const dest = path ? join(dirname(file), path) : file
    const why = file + ' links to ' + url
    assert.ok(
      !isAbsolute(path) &&
        !dest.startsWith('..') &&
        statSync(dest, { throwIfNoEntry: false })?.isFile(),
      why,
    )
    if (!dest.endsWith('.md')) continue
    if (file === 'start.md' || file === 'skills/stillchord/SKILL.md')
      assert.ok(gatewayModules.includes(dest.replaceAll(sep, '/')), why)
    guides.add(dest)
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
const { product, wire, local } = JSON.parse(
  read('stillchord_contract/commands.json'),
).version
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
for (const path of ['README.md', 'start.md']) {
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
