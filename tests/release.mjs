import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'

const read = (name) => readFileSync(name, 'utf8')
const manifest = JSON.parse(
  execFileSync('cargo', [
    'metadata',
    '--locked',
    '--no-deps',
    '--format-version',
    '1',
  ]),
)
const version = manifest.packages.find((p) => p.name === 'stillchord').version
const binary = process.env.STILLCHORD_BIN || 'target/debug/stillchord'
assert.match(
  execFileSync(binary, ['--version'], { encoding: 'utf8' }),
  /^stillchord /,
)
assert.equal(
  execFileSync(binary, ['--version'], { encoding: 'utf8' })
    .trim()
    .split(' ')[1],
  version,
)
assert.ok(
  read('CHANGELOG.md')
    .split('## ')[1]
    .startsWith(version + ' '),
)
for (const file of [
  'README.md',
  'standalone.md',
  'start.md',
  'relay/index.html',
  'relay/console.txt',
]) {
  const value = read(file)
  assert.ok(value.includes(version), file + ' needs the release version')
  for (const [, tag] of value.matchAll(
    /github\.com\/tylerstraub\/stillchord\/(?:releases\/(?:download|tag)|blob)\/v([^/)"'<>\s]+)/g,
  ))
    assert.equal(tag, version, file + ' refers to a different release')
}
for (const file of ['src/help.txt', 'start.md', 'managed/README.md']) {
  const guide = read(file)
  for (const term of ['inbox', 'accepted', 'unread', 'search'])
    assert.ok(guide.includes(term), file + ' omits ' + term)
}
console.log(
  'PASS binary, release links and managed onboarding agree at ' + version,
)
