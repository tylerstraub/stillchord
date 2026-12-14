const $ = s => document.querySelector(s)
const all = s => [...document.querySelectorAll(s)]
const stations = [
  { name:'Terminal 59', role:'Public market', shape:'M8 14 24 5 40 14 40 33 24 43 8 33Z M8 14 24 24 40 14 M24 24V43 M16 10 32 19V30',
    heading:'Welcome to the exchange, Rider.',
    text:'Looking for a buyer? Check the open orders before unloading your hold. The freight desk can tell you which routes need a courier.',
    services:['Buy orders','Freight inquiries'] },
  { name:'Drift Observatory', role:'Survey desk', shape:'M4 30 40 12 35 27 23 33Z M23 33 15 43 M22 33 29 43 M11 43H33 M21 22 15 10 M10 16A8 8 0 0 1 21 6 M6 18A12 12 0 0 1 22 2',
    heading:'Three notes in the dark.',
    text:'Our last sweep picked up a repeating pulse beyond the debris field. Compare your readings with ours before you set out again.',
    services:['Survey archive','Signal reports'] },
  { name:'Cinder Relay', role:'Correspondence', shape:'M25 12 15 42 M25 12 34 42 M19 31H31 M15 7Q4 16 15 24 M34 7Q46 16 34 24 M9 3Q-5 16 9 28 M40 3Q54 16 40 28 M22 12H27V17H22Z',
    heading:'Your signal carries this far.',
    text:'The relay is listening. Read the public dispatches left by passing crews. Keep personal details and private routes out of this channel.',
    services:['Public dispatches','Relay status'] },
]
const descriptions = {
  retry:'Four signed messages. No chain transactions.',
  expire:'The reply reached its exact deadline. Request a fresh one.',
  tamper:'The text changed after signing. The modified greeting was withheld.',
  rotate:'The desk changed keys in transit. The old answer was withheld.',
  offline:'The desk went offline before it answered. Delivery is unknown.',
}
const labels = ['Discovery query','Disclosure','Greeting request','Public greeting']
const greeting = base + 'greeting/1.0'
let selected = 0, view = 0, trace = [], received, failure, mode, packet = 3, busy = false, caller
const desks = []
orbit($('canvas'))

function node(tag, value, cls) {
  const el = document.createElement(tag)
  el.textContent = value
  if (cls) el.className = cls
  return el
}
async function identity() {
  const pair = await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])
  const key = encode(new Uint8Array(await crypto.subtle.exportKey('raw',pair.publicKey)))
  return { key, privateKey:pair.privateKey }
}
function show(next) {
  if (busy) return
  view = next
  all('.tabs button').forEach((b,i) => b.setAttribute('aria-pressed',i === next))
  const panel = $('#mail')
  const title = stations[selected].name
  panel.replaceChildren()
  if (failure) {
    panel.append(node('div',title+' / Local check','from'),node('h3',failure),node('p',mode === 'retry' ? 'No greeting could be verified.' : descriptions[mode]))
    if (view !== 2 || !trace.length) return
  }
  if (view === 0) {
    const { heading, text:message, services } = received
    const tags = node('div','','tags')
    services.forEach(service => tags.append(node('span',service)))
    const inspect = node('button','Inspect signature in Builder  →','text')
    inspect.onclick = () => { packet = 3; show(2); $('.tabs button:last-child').focus() }
    panel.append(node('div',title+'  /  Public greeting','from'),node('h3',heading),node('p',message),tags,inspect)
  } else if (view === 1) {
    panel.append(node('div','Services signed by a demo key','from'),
      node('pre',JSON.stringify({protocol:greeting, realm:trace[3].data.realm,
        services:received.services, permissions:[], automatic_actions:[]},null,2)),
      node('p','A greeting grants no authority to trade or move cargo.'))
  } else {
    const row = node('div','','bar')
    const select = node('select','')
    select.setAttribute('aria-label','Signed packet')
    const info = node('div','','meta')
    const raw = node('pre','')
    const decoded = node('pre','')
    const details = node('details','')
    details.append(node('summary','Inspect signed envelope'),raw)
    trace.forEach((_,i) => select.add(new Option((i+1)+' · '+labels[i],i)))
    function inspect() {
      const entry = trace[packet]
      info.textContent = entry.state+' · '+utf8.encode(entry.wire).length+' bytes'
      decoded.textContent = JSON.stringify(entry.data,null,2)
      raw.textContent = entry.wire
    }
    packet = Math.min(packet,trace.length-1)
    select.value = packet
    select.onchange = () => { packet = Number(select.value); inspect() }
    row.append(select,node('span','Ed25519 / Local keys','meta'))
    panel.append(row,info,node('p','Both peers run in this tab. Signing authenticates a key, not a game identity.'),decoded,details)
    inspect()
  }
}

async function arrive(index, action) {
  if (busy) return
  busy = true
  selected = index
  mode = action
  trace = []
  received = null
  failure = null
  packet = 3
  const status = $('#status')
  status.textContent = 'Checking…'
  $('#mail').replaceChildren()
  $('#result').textContent = 'Checking the contact and message signatures…'
  all('button').forEach(b => b.disabled = true)
  all('.station').forEach((b,i) => b.setAttribute('aria-pressed',i === index))
  all('#actions button').forEach(b => b.setAttribute('aria-pressed',b.dataset.mode === mode && mode !== 'retry'))
  try {
    caller ??= await identity()
    const desk = desks[index] ??= await identity()
    const realm = 'demo.station.' + index
    const now = Math.floor(Date.now()/1000)
    const deadline = now + 60
    const make = (from,to,type,body,q) => ({
      id:fresh(), typ:'application/didcomm-plain+json', type, from:did(from.key), to:[did(to.key)],
      created_time:now, expires_time:deadline, realm, body, ...(q ? {thid:q.id} : {})
    })
    async function sendMessage(m, signer, target, q, kind) {
      let wire = await sign(m,signer.privateKey)
      const last = trace.length === 3
      if (last && mode === 'tamper') {
        const env = JSON.parse(wire)
        env.payload = json({...m, body:{...m.body,heading:'Unverified edit'}})
        wire = JSON.stringify(env)
      }
      if (last && mode === 'rotate') desks[index] = await identity()
      const entry = {wire, state:'Rejected · untrusted data', data:parse(text.decode(bytes(JSON.parse(wire).payload)))}
      trace.push(entry)
      const context = {wire, realm, sender:last ? desks[index].key : signer.key, recipient:target.key,
        now:last && mode === 'expire' ? deadline : now, kind,
        ...(q ? {expected:q.id, deadline:q.expires_time} : {})}
      const value = kind ? await verify(context,'greeting') : await authenticate(context, greeting+(q ? '/message' : '/read'))
      entry.state = 'Verified at receipt'
      return value
    }
    const query = make(caller,desk,discovery+'queries',{queries:[{'feature-type':'protocol',match:base+'*'}]})
    await sendMessage(query,caller,desk,null,'queries')
    if (mode === 'offline') throw Error('No answer received')
    const answer = make(desk,caller,discovery+'disclose',{disclosures:[{'feature-type':'protocol',id:greeting}]},query)
    const protocols = await sendMessage(answer,desk,caller,query,'disclose')
    valid(protocols.includes(greeting),'No greeting advertised')
    const read = make(caller,desk,greeting+'/read',{})
    const request = await sendMessage(read,caller,desk)
    valid(same(request.body,{}))
    const {heading,text:message,services} = stations[index]
    const mail = make(desk,caller,greeting+'/message',{heading,text:message,services},request)
    const result = await sendMessage(mail,desk,caller,read)
    valid(typeof result.body.heading === 'string' && typeof result.body.text === 'string' &&
      Array.isArray(result.body.services) && result.body.services.every(s => typeof s === 'string'))
    received = result.body
  } catch (e) {
    failure = e.name === 'NotSupportedError' || !crypto.subtle ? 'Use a browser with Ed25519 support' : e.message
  } finally {
    busy = false
    all('button').forEach(b => b.disabled = false)
    status.textContent = failure ? (mode === 'offline' ? 'Offline' : 'Withheld') : '✓ Demo signature'
    $('#actions .solid').textContent = mode === 'offline' ? 'Reconnect' : failure ? 'Try again' : 'New greeting'
    status.classList.toggle('bad',!!failure)
    $('#result').textContent = failure && mode === 'retry' ? 'Signing unavailable. Try a current browser.' : descriptions[mode]
    show(view)
  }
}
stations.forEach((station,index) => {
  const button = node('button','','station')
  button.innerHTML = '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="'+station.shape+'"/></svg>'
  const name = node('span','')
  name.append(node('strong',station.name),node('small',station.role))
  const arrow = node('span','›')
  arrow.setAttribute('aria-hidden','true')
  button.append(name,arrow)
  button.onclick = () => arrive(index,'retry')
  $('#stations').append(button)
})
all('.tabs button').forEach((b,i) => b.onclick = () => show(i))
all('#actions button').forEach(b => b.onclick = () => arrive(selected,b.dataset.mode))
await arrive(0,'retry')
