import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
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
const [name, reported] = execFileSync(binary, ['--version'], {
  encoding: 'utf8',
})
  .trim()
  .split(' ')
assert.equal(name, 'stillchord')
assert.equal(reported, version)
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

// Check relative inline links in the guides, including simple heading
// anchors. Keep verification offline and usable in a source archive.
const guides = new Set(['README.md'])
const slug = (title) =>
  title.toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-')
for (const file of guides) {
  for (const [, link] of read(file).matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z]+:/i.test(link)) continue
    const [path, anchor] = link.split('#')
    const target = path ? join(dirname(file), path) : file
    const message = file + ' has a broken link to ' + link
    assert.ok(!target.startsWith('../') && !path.startsWith('/'), message)
    assert.ok(statSync(target, { throwIfNoEntry: false })?.isFile(), message)
    if (!target.endsWith('.md')) continue
    guides.add(target)
    if (!anchor) continue
    const headings = [...read(target).matchAll(/^#+ (.+)$/gm)]
    assert.ok(headings.some(([, title]) => slug(title) === anchor), message)
  }
}
console.log('PASS local links across ' + guides.size + ' guides')
