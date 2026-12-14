import { readFileSync } from 'node:fs'
import { verify } from '../demo/wire.js'
try {
  const protocols = await verify(JSON.parse(readFileSync(0,'utf8')))
  console.log(JSON.stringify({accepted:true, protocols}))
} catch {
  console.log('{"accepted":false}')
}
