import { orbit } from './orbit.js'
const $ = (selector) => document.querySelector(selector)
const paths = {
  mail: 'M2 5h20v14H2z M2 5l10 8L22 5',
  code: 'M7 6l-6 6 6 6M17 6l6 6-6 6M14 3l-4 18',
  bookmark: 'M5 3h14v18l-7-5-7 5z',
  search: 'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  radio: 'M5 4Q-2 12 5 20M19 4Q26 12 19 20M8 7Q3 12 8 17M16 7Q21 12 16 17M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  market: 'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  freight: 'M2 7l10-5 10 5v10l-10 5-10-5zM2 7l10 5 10-5M12 12v10M7 4l10 5',
  tick: 'M4 12l5 5L20 6',
}
function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('width', size)
  svg.setAttribute('height', size)
  svg.setAttribute('aria-hidden', 'true')
  path.setAttribute('d', paths[name])
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('fill', 'none')
  path.setAttribute('stroke-width', '1.6')
  svg.append(path)
  return svg
}
for (const n of document.querySelectorAll('[data-icon]')) n.prepend(icon(n.dataset.icon))
orbit($('canvas'))
const key = (n) => JSON.stringify([n.network, n.tenant, n.assembly, n.publisher, n.revision])
const stamp = (ms) => new Date(ms).toISOString().slice(11, 16)
const short = (s) => (s.length > 24 ? s.slice(0, 8) + '…' + s.slice(-6) : s)
const names = (n) => {
  const [station, ...subject] = n.title.split(' · ')
  return subject.length ? [station, subject.join(' · ')] : [short(n.assembly), station]
}
const serviceMap = {
  'market.buy_orders': ['market', 'Buy orders'],
  'freight.inquiries': ['freight', 'Freight inquiries'],
}
const flags = new Map()
function status(id) {
  if (!flags.has(id)) {
    let saved
    try {
      saved = localStorage.getItem('sc1:' + id)
    } catch {
      /* Session only */
    }
    flags.set(id, { read: saved?.includes('r') ?? false, saved: saved?.includes('s') ?? false })
  }
  return flags.get(id)
}
function flag(id, props) {
  const f = Object.assign(status(id), props)
  try {
    localStorage.setItem('sc1:' + id, (f.read ? 'r' : '') + (f.saved ? 's' : ''))
  } catch {
    /* Session only */
  }
}
let messages = [],
  selected,
  filter = 'All',
  mode = 'Rider',
  state = '',
  last = ''
const narrow = matchMedia('(max-width:740px)')
const set = (selector, text) => {
  $(selector).textContent = text
}
function mark(button, on) {
  button.classList.toggle('selected', on)
  button.setAttribute('aria-pressed', String(on))
}
function add(target, tag, text, style = '') {
  const el = document.createElement(tag)
  el.textContent = text
  el.className = style
  target.append(el)
  return el
}
function rows() {
  const query = $('input').value.trim().toLowerCase()
  return messages.filter(({ record: n }) => {
    const f = status(key(n))
    return (
      (filter === 'All' || (filter === 'Unread' ? !f.read : f.saved)) &&
      [n.title, n.body, n.publisher, n.assembly, ...n.services].join(' ').toLowerCase().includes(query)
    )
  })
}
function render() {
  const list = $('#list')
  list.replaceChildren()
  for (const b of $('#filters').children) mark(b, b.textContent === filter)
  const visible = rows()
  const selectedMessage = messages.find((m) => key(m.record) === selected)
  set('#count', messages.filter((m) => !status(key(m.record)).read).length + ' UNREAD')
  for (const { record: n, payload } of visible) {
    const id = key(n),
      f = status(id),
      [name, subject] = names(n)
    const button = add(list, 'button', '', 'row')
    const type = serviceMap[payload.services[0]]?.[0] ?? 'radio'
    add(button, 'span', '', 'symbol').append(icon(type, 22))
    const copy = add(button, 'span', '', 'copy')
    add(copy, 'strong', name)
    add(copy, 'em', subject)
    const meta = add(button, 'span', stamp(n.issued_ms), 'stamp')
    const badges = add(meta, 'span', '')
    if (f.saved) badges.append(icon('bookmark', 13))
    if (!f.read) add(badges, 'i', '', 'unread')
    mark(button, id === selected)
    button.onclick = () => {
      selected = id
      flag(id, { read: true })
      document.body.classList.add('open')
      render()
    }
  }
  if (!visible.length) add(list, 'p', messages.length ? 'No matching transmissions.' : 'No active notices.')
  $('#detail').hidden = !selectedMessage
  $('#empty').hidden = !!selectedMessage
  if (!selectedMessage) {
    document.body.classList.remove('open')
    for (const el of ['#station', '#subject', '#body', '#identity', '#source', 'pre', '#services'])
      set(el, '')
    return
  }
  const { record: n, payload } = selectedMessage
  const f = status(selected)
  for (const b of $('#views').children) mark(b, b.textContent === mode)
  $('#machine').hidden = mode !== 'Agent'
  $('#rider').hidden = mode !== 'Rider'
  const [station, subject] = names(n)
  set('#station', station)
  set('#subject', subject)
  set('#body', n.body)
  set(
    '#identity',
    short(n.publisher) + '  /  ' + (state === 'Demo' ? 'Simulated sender' : 'Localnet controller'),
  )
  set('#issued', stamp(n.issued_ms) + ' UTC')
  set('#revision', String(n.revision).padStart(2, '0'))
  set('pre', JSON.stringify(payload, null, 2))
  set(
    '#source',
    [
      'Network  ' + n.network,
      'Tenant   ' + n.tenant,
      (state === 'Demo' ? 'Station  ' : 'Beacon   ') + n.assembly,
      'Sender   ' + n.publisher,
      state === 'Demo'
        ? 'Fictional fixture. No signature.'
        : 'Pinned local package and object. No Frontier ownership claim.',
    ].join('\n'),
  )
  const services = $('#services')
  services.replaceChildren()
  for (const id of payload.services) {
    const [type, label] = serviceMap[id]
    add(services, 'span', label, 'service').prepend(icon(type))
  }
  if (!payload.services.length) set('#services', 'None advertised')
  $('#read').replaceChildren(icon(f.read ? 'mail' : 'tick'), f.read ? 'Mark unread' : 'Mark read')
  $('#save').replaceChildren(icon('bookmark'), f.saved ? 'Saved' : 'Save')
  mark($('#save'), f.saved)
  tick()
}
function tick() {
  set('#utc', stamp(Date.now()) + ' UTC')
  const current = messages.find((m) => key(m.record) === selected)
  if (!current) return
  const secs = Math.max(0, Math.ceil((current.record.expires_ms - Date.now()) / 1000))
  set(
    '#expiry',
    [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60]
      .map((n) => String(n).padStart(2, '0'))
      .join(':'),
  )
}
function localFirst(id) {
  status(id)
  try {
    return localStorage.getItem('sc1:' + id) === null
  } catch {
    return true
  }
}
function choose() {
  const first = rows()[0]
  selected = first ? key(first.record) : undefined
  if (selected && !narrow.matches && filter === 'All' && !$('input').value && localFirst(selected))
    flag(selected, { read: true })
  render()
}
for (const b of $('#filters').children)
  b.onclick = () => {
    filter = b.textContent
    choose()
  }
for (const b of $('#views').children)
  b.onclick = () => {
    mode = b.textContent
    render()
  }
$('#save').onclick = () => {
  flag(selected, { saved: !status(selected).saved })
  render()
}
$('#read').onclick = () => {
  flag(selected, { read: !status(selected).read })
  render()
}
$('#back').onclick = () => document.body.classList.remove('open')
$('input').oninput = choose
async function refresh() {
  let data
  try {
    if (window.demo) {
      data = { state: 'Demo', messages: window.demo.filter((m) => m.record.expires_ms > Date.now()) }
    } else {
      const response = await fetch('/feed', { signal: AbortSignal.timeout(2000) })
      data = await response.json()
    }
  } catch {
    data = { state: 'Offline', messages: [] }
  }
  const snapshot = JSON.stringify(data)
  if (snapshot !== last) {
    last = snapshot
    messages = data.messages
    state = data.state
    set('#state', state === 'Demo' ? 'Demo feed' : state)
    set('#foot', state === 'Demo' ? 'Simulated traffic  /  Local inbox' : 'Localnet  /  Read only')
    if (messages.some((m) => key(m.record) === selected)) render()
    else choose()
  }
  setTimeout(refresh, 750)
}
setInterval(tick, 1000)
refresh()
