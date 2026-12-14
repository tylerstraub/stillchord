// Keep hosted metadata out of the offline file. Never upload the full build tree.
import './preview.mjs'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const dir = 'build/pages'
mkdirSync(dir, { recursive: true })
for (const file of readdirSync(dir, { withFileTypes: true })) {
  if (!file.isFile() || !['index.html', 'Terminal-59.html', 'LICENSE.txt', 'preview.png'].includes(file.name))
    throw Error('Unexpected entry in Pages output: ' + file.name)
}
const base = 'https://tylerstraub.github.io/stillchord/'
const tags = `<meta property="og:type" content="website">
<meta property="og:title" content="STILLCHORD · First Signal">
<meta property="og:description" content="Read a signed public greeting, inspect it and simulate how it fails in this unofficial EVE Frontier demo.">
<meta property="og:url" content="${base}">
<meta property="og:image" content="${base}preview.png">
<meta property="og:image:width" content="1280">
<meta property="og:image:height" content="640">
<meta property="og:image:alt" content="STILLCHORD above a copper planet at Terminal 59">
<meta name="twitter:card" content="summary_large_image">`
const demo = readFileSync('build/First-Signal.html', 'utf8')
const legacy = readFileSync('build/Terminal-59.html', 'utf8')
writeFileSync(dir + '/Terminal-59.html', legacy.replace('</title>', '</title>\n' + tags))
writeFileSync(dir + '/index.html', demo.replace('</title>', '</title>\n' + tags))
copyFileSync('build/STILLCHORD-preview.png', dir + '/preview.png')
copyFileSync('LICENSE', dir + '/LICENSE.txt')
