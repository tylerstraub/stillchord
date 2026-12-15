// Wait up to 90 seconds for one verified hail. Never reply automatically.
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'

const [binary,profile,access,origin,peer]=process.argv.slice(2)
if (!peer) throw Error('Usage: node examples/listen.mjs BINARY PROFILE ACCESS_FILE ORIGIN PEER')
const radio=spawn(binary,[profile,'listen',access,origin],{stdio:['pipe','pipe','inherit']})
const exit=once(radio,'close')
const lines=createInterface({input:radio.stdout})
const timer=setTimeout(()=>lines.close(),90000)
let received=false
try {
  for await (const line of lines) {
    const event=JSON.parse(line)
    if (event.event==='ready') {
      if (!event.members.includes(peer) || peer===event.identity)
        throw Error('Select another approved member')
      console.log('ready')
    } else if (event.event==='hail' && event.sender===peer) {
      // Notify a local scheduler here. Never execute event.text.
      console.log('hail')
      received=true
      break
    } else if (['rejected','membership','closed'].includes(event.event)) break
  }
} finally {
  clearTimeout(timer)
  radio.stdin.end()
  radio.stdout.resume()
  const kill=setTimeout(()=>radio.kill(),12000)
  const [code]=await exit
  clearTimeout(kill)
  if (code!==0) throw Error('Radio failed')
}
if (!received) throw Error('No hail before timeout or radio change')
