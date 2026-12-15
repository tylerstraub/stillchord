// Optional JSON-lines adapter. CLI subprocesses own all MLS state.
// Only stdin can issue a local command. Relay frames only reach "open".
import WebSocket from 'ws'
import { spawnSync } from 'node:child_process'
import { readFileSync, lstatSync } from 'node:fs'
import { createInterface } from 'node:readline'

const [profile,origin,accessFile]=process.argv.slice(2)
const url=new URL(origin)
if (!profile || !accessFile || url.href!==url.origin+'/' ||
    !(url.protocol==='wss:' || (url.protocol==='ws:' && url.hostname==='127.0.0.1')))
  throw Error('Expected PROFILE WSS_ORIGIN ACCESS_FILE')
const info=lstatSync(accessFile)
if(!info.isFile() || (info.mode & 0o077)) throw Error("Use a private access file (0600)")
const token=readFileSync(accessFile,'utf8').trim()
if(!/^[\w-]{43}$/.test(token)) throw Error('Invalid relay access file')
const emit=value=>console.log(JSON.stringify(value))
function local(action,input={}) {
  const result=spawnSync(process.env.STILLCHORD_BIN||'./target/debug/stillchord',[profile,action],{
    input:JSON.stringify(input),encoding:'utf8',timeout:10000
  })
  if(result.status!==0) throw Error('Local operation declined')
  return JSON.parse(result.stdout)
}
const status=local('status')
if(!status.members) throw Error('Join or create a channel first')
url.pathname='/v1/'+status.route
const ws=new WebSocket(url,{headers:{Authorization:'Bearer '+token},
  maxPayload:16384,perMessageDeflate:false,handshakeTimeout:10000})
ws.on('error',()=>{process.exitCode=1})
ws.on('close',code=>{
  emit({event:'closed',code,delivery:'unknown'})
  if(code!==1000) process.exitCode=1
  process.stdin.destroy()
})
ws.on('open',()=>{
  emit({event:'ready',...status})
  const lines=createInterface({input:process.stdin})
  lines.on('line',line=>{
    if(ws.readyState!==1) return
    try {
      const data=JSON.parse(line)
      if(ws.bufferedAmount>65536) throw Error()
      if(typeof data.text==='string') {
        const {frame}=local('seal',{text:data.text})
        ws.send(Buffer.from(frame,'base64url'))
        emit({event:'submitted',delivery:'unknown'})
      } else if(data.add || data.remove) {
        const change=data.add ? local('add',data.add) : local('remove',data.remove)
        // Retain this output for missed updates. Never send the Welcome via this socket.
        emit({event:'update',...change,delivery:'unknown'})
        ws.send(Buffer.from(change.frame,'base64url'))
      } else throw Error()
    } catch {emit({event:'declined'})}
  })
  lines.on('close',()=>ws.close(1000))
})
ws.on('message',(data,binary)=>{
  try {
    if(!binary) throw Error()
    const out=local('open',{frame:data.toString('base64url')})
    emit({event:out.sender?'received':'membership',...out})
    if(out.removed) ws.close(1000)
  } catch {emit({event:'rejected'})}
})
