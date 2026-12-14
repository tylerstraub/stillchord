import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'

const read = path => readFileSync(path,'utf8')
const js = ['terminal/orbit.js','demo/wire.js','demo/app.js']
  .map(path => read(path).replace(/^export /gm,'')).join('\n')
mkdirSync('build',{recursive:true})
writeFileSync('build/First-Signal.html',read('demo/index.html')
  .replace('/* style */',() => read('demo/style.css'))
  .replace('/* app */',() => js))
