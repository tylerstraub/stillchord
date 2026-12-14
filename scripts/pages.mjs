// Publish only the portable demo and license. Never upload the full build tree.
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs'

const dir = 'build/pages'
mkdirSync(dir, { recursive: true })
for (const file of readdirSync(dir, { withFileTypes: true })) {
  if (!file.isFile() || !['index.html', 'LICENSE.txt'].includes(file.name))
    throw Error('Unexpected entry in Pages output: ' + file.name)
}
copyFileSync('build/Terminal-59.html', dir + '/index.html')
copyFileSync('LICENSE', dir + '/LICENSE.txt')
