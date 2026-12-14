// Export both offline demos. Only First Signal signs with ephemeral browser keys.
import './mail.mjs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, writeFileSync } from 'node:fs'

const server = spawn(process.execPath, ['build/scripts/terminal.js', '--test'], {
  stdio: ['ignore', 'pipe', 'inherit'],
})
try {
  const [line] = await once(server.stdout, 'data')
  const { messages, fixtureStart } = await (await fetch(line.toString().trim() + '/feed')).json()
  // Store offsets so rebuilding produces identical bytes across wall clocks.
  for (const {record,payload} of messages) {
    record.issued_ms -= fixtureStart
    record.expires_ms -= fixtureStart
    payload.expires_ms -= fixtureStart
  }
  const read = (name) => readFileSync('terminal/' + name, 'utf8')
  const template = read('index.html')
  const demo = JSON.stringify(messages).replaceAll('<', '\\u003c')
  const js = [
    'window.demo=' + demo,
    'const delta=Date.now()',
    'for(const {record,payload} of window.demo){record.issued_ms+=delta;record.expires_ms+=delta;payload.expires_ms+=delta}',
    read('orbit.js').replace('export function', 'function'),
    read('app.js').replace(/^import [^\n]+/, ''),
  ].join(';\n')
  const html = template
    .replace('<link rel="stylesheet" href="/style.css">', () => '<style>' + read('style.css') + '</style>')
    .replace(
      '<script type="module" src="/app.js"></script>',
      () => '<script type="module">' + js + '</script>',
    )
  writeFileSync('build/Terminal-59.html', html)
} finally {
  server.kill()
}
