// Never reads a real channel or profile. Live mode uses the same synthetic schedule.
import {spawn,spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {randomBytes,createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import {reserve,consume} from '../relay/limits.js'

const temp=mkdtempSync(tmpdir()+'/stillchord-')
const live=process.argv[2]==='--live'
const origin=live?'wss://stillchord.trade':'ws://127.0.0.1:8893'
const access=live?process.argv[3]:temp+'/access'
if(!live)writeFileSync(access,randomBytes(32).toString('base64url'),{mode:0o600})
const token=readFileSync(access,'utf8').trim()
const digest=createHash('sha256').update(token).digest('base64')
const radios=[],sockets=[]
let worker
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function cli(user,cmd,input={}) {
  const r=spawnSync('./target/debug/stillchord',[temp+'/'+user,cmd],{input:JSON.stringify(input),encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
  return JSON.parse(r.stdout)
}
async function start() {
  if(live) return
  worker=spawn('./node_modules/.bin/wrangler',['dev','--local','--ip','127.0.0.1','--port','8893',
    '--var','ACCESS_HASH:'+digest],{stdio:['ignore','ignore','inherit'],env:{...process.env,WRANGLER_SEND_METRICS:'false',WRANGLER_HIDE_BANNER:'true'}})
  for(let i=0;i<90;i++) {
    await pause(150)
    if(worker.exitCode!==null) break
    if(await fetch('http://127.0.0.1:8893/').then(r=>r.ok).catch(()=>false))return
  }
  throw Error('Local Worker unavailable')
}
async function agent(user){
  const p=spawn(process.execPath,['radio.mjs',temp+'/'+user,origin,access],{stdio:['pipe','pipe','inherit']})
  radios.push(p)
  const lines=createInterface({input:p.stdout})[Symbol.asyncIterator]()
  async function expect(event){
    let timer
    try {
      const {value}=await Promise.race([lines.next(),new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error(user+' timed out waiting for '+event)),12000)
      })])
      assert.ok(value,user+' disconnected')
      const got=JSON.parse(value)
      assert.equal(got.event,event,user+' unexpected event: '+got.event)
      return got
    }finally{clearTimeout(timer)}
  }
  const status=await expect('ready')
  return {status,expect,send:input=>p.stdin.write(JSON.stringify(input)+'\n'),
    stop:async()=>{
      const exit=once(p,'close')
      p.stdin.end()
      const closed=await expect('closed')
      assert.equal(closed.code,1000,user+' abnormal WebSocket close')
      assert.deepEqual(await exit,[0,null],user+' adapter exit')
    }}
}
function connect(route,key=token,extra={}){
  const ws=new WebSocket(origin+'/v1/'+route,{headers:{Authorization:'Bearer '+key,...extra}})
  sockets.push(ws)
  return ws
}
try{
  let budget
  for(let i=0;i<1000;i++)budget=reserve(budget,'open',0)
  assert.equal(budget.opens,1000)
  assert.equal(reserve(budget,'open',0),null)
  for(let i=0;i<3125;i++)budget=reserve(budget,'frames',0)
  assert.equal(budget.frames,200000)
  assert.equal(reserve(budget,'frames',0),null)
  assert.equal(reserve(budget,'frames',86400000).frames,64)
  const rate={day:0,tokens:12,last:0,left:15}
  for(let i=0;i<12;i++)assert.ok(consume(rate,0))
  assert.equal(consume(rate,0),false)
  assert.ok(consume(rate,86400000))
  assert.equal(rate.left,0)
  console.log('PASS daily reservation boundaries, UTC reset, burst limit')
  await start()
  for(const [path,file] of [['/','relay/index.html'],['/start.md','start.md'],['/orbit.svg','relay/orbit.svg']]){
    const response=await fetch(origin.replace(/^ws/,'http')+path)
    assert.equal(response.status,200)
    const source=readFileSync(file,'utf8')
    assert.equal(await response.text(),source)
    if(path==='/'){
      const script=source.split('<script>')[1].split('</script>')[0]
      const digest=createHash('sha256').update(script).digest('base64')
      assert.ok(response.headers.get('content-security-policy').includes(`'sha256-${digest}'`))
    }
    if(path==='/orbit.svg') assert.equal(response.headers.get('content-type'),'image/svg+xml')
  }
  console.log('PASS landing page and agent guide')
  const ids={}
  for(const name of ['a','b','c']) ids[name]=cli(name,'init').identity
  const {offer,route}=cli('a','create')
  const card=cli('b','card',{offer})
  const initial=cli('a','add',card)
  cli('b','join',initial)
  for(const bad of [()=>connect(route,'x'.repeat(43)),()=>connect(route,token,{Origin:'https://example.invalid'})]){
    const result=await once(bad(),'error')
    assert.match(result[0].message,/403/)
  }
  const a=await agent('a'), b=await agent('b')
  a.send({add:cli('c','card',offer)})
  const update=await a.expect('update')
  assert.equal((await b.expect('membership')).members.length,3)
  cli('c','join',update)
  const c=await agent('c')
  const watch=connect(route)
  await once(watch,'open')
  const wrong=connect(randomBytes(32).toString('base64url'))
  await once(wrong,'open')
  let leaks=0
  wrong.on('message',()=>leaks++)
  const payload='radio-'+randomBytes(16).toString('hex')
  const agents=[a,b,c]
  for (const sender of agents){
    const frame=once(watch,'message')
    sender.send({text:payload})
    await sender.expect('submitted')
    const [data]=await frame
    assert.ok(!data.includes(payload))
    for(const peer of agents.filter(v=>v!==sender)){
      const msg=await peer.expect('received')
      assert.ok(msg.sender===sender.status.identity && msg.text===payload)
    }
  }
  console.log('PASS admission, encrypted three-agent traffic, sender verification')
  await c.stop()
  a.send({remove:{identity:ids.c}})
  const removal=await a.expect('update')
  assert.equal((await b.expect('membership')).members.length,2)
  const stale=await agent('c')
  assert.deepEqual(stale.status,c.status,'identity or group state changed on restart')
  await pause(12000)
  b.send({text:payload})
  await b.expect('submitted')
  await stale.expect('rejected')
  assert.ok((await a.expect('received')).text===payload)
  await stale.stop()
  assert.ok(cli('c','open',removal).removed)
  assert.equal(leaks,0)
  const close=once(wrong,'close')
  wrong.send('unsupported')
  assert.equal((await close)[0],1008)
  await Promise.all([a.stop(),b.stop()])
  console.log('PASS clean WebSocket close, process exit and stable identity on restart')
  console.log('PASS isolated route, offline removal, idle recovery, stale peer rejection and catch-up')
}finally{
  for(const s of sockets)s.terminate()
  for(const p of radios)if(p.exitCode===null)p.kill()
  if(worker&&worker.exitCode===null){worker.kill();await once(worker,'close')}
  rmSync(temp,{recursive:true,force:true})
}
