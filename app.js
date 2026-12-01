const $ = (id) => document.getElementById(id)

const brandBytes = Uint8Array.from(atob($('brand-image').content.textContent), (character) => character.charCodeAt(0))
const brandUrl = URL.createObjectURL(new Blob([brandBytes], {type: 'image/png'}))
$('metro-mark').addEventListener('load', () => URL.revokeObjectURL(brandUrl), {once: true})
$('metro-mark').src = brandUrl
const list = (value) => Array.isArray(value) ? value : []
const clean = (value) => typeof value === 'string' ? value.trim() : ''
const has = (value) => {
  if (Array.isArray(value)) return value.some(has)
  if (value && typeof value === 'object') return Object.values(value).some(has)
  return typeof value === 'string' ? Boolean(value.trim()) : Boolean(value)
}

function element(tag, label = '', className = '') {
  const node = document.createElement(tag)
  node.textContent = label
  node.className = className
  return node
}

function button(label, action, className = 'soft') {
  const node = element('button', label, className)
  node.type = 'button'
  node.addEventListener('click', action)
  return node
}

const demo = {
  source: '演示路线',
  start: '购物公园',
  end: '上梅林',
  seconds: 0,
  legs: [
    {line: '1号线', color: '#00ab4f', direction: '罗湖', opposite: '机场东', from: '购物公园', to: '会展中心',
      stops: ['会展中心'], complete: true, walk: []},
    {line: '4号线', color: '#cc0000', direction: '牛湖', opposite: '福田口岸', from: '会展中心', to: '上梅林',
      stops: ['市民中心', '少年宫', '莲花北', '上梅林'], complete: true, walk: []},
  ],
  finalWalk: [],
}

function parseRoutes(data, start, end) {
  if (String(data?.status) !== '1' || !Array.isArray(data?.route?.transits)) {
    throw new Error('请选择有效的高德 Web 服务公交路径规划 JSON（v3）。')
  }
  return data.route.transits.flatMap((transit) => {
    const legs = []
    let walk = []
    let exit = ''
    for (const segment of list(transit?.segments)) {
      if (!segment || has(segment.railway) || has(segment.taxi)) return []
      walk.push(...list(segment.walking?.steps).map((step) => clean(step?.instruction)).filter(Boolean))
      if (!walk.length && Number(segment.walking?.distance) > 0) {
        walk.push('步行约 ' + Number(segment.walking.distance) + ' 米，沿现场指引前往。')
      }
      const lines = list(segment.bus?.buslines)
      if (!lines.length && has(segment.bus)) {
        // AMap uses empty arrays and objects for absent subfields.
        if (Object.keys(segment.bus).some((key) => key !== 'buslines')) return []
      }
      if (lines.length) {
        const rail = lines.find((line) => line && /地铁/.test(clean(line.type)) &&
          clean(line.name) && clean(line.departure_stop?.name) && clean(line.arrival_stop?.name))
        if (!rail) return []
        const name = rail.name.replace(/（/g, '(').replace(/）/g, ')')
        const line = name.split('(')[0]
        const ends = [...name.matchAll(/\(([^()]*)\)/g)].map((match) =>
          match[1].split(/\s*(?:[-–—→－]+|⇀)\s*/)).filter((pair) => pair.length > 1).at(-1) || []
        const from = clean(rail.departure_stop.name)
        const to = clean(rail.arrival_stop.name)
        const via = list(rail.via_stops).map((stop) => clean(stop?.name))
        const complete = via.every(Boolean) && /^\d+$/.test(String(rail.via_num)) &&
          via.length === Number(rail.via_num)
        const lineName = line.replace(/^地铁\s*/, '').trim()
        legs.push({line: lineName, color: colorForLine(lineName), direction: ends.length > 1 ? ends.at(-1) : '',
          opposite: ends.length > 1 ? ends[0] : '', from, to, seconds: Number(rail.duration) || 0,
          stops: complete ? [...via, to] : [to], complete, walk, entrance: clean(segment.entrance?.name)})
        walk = []
        exit = ''
      }
      exit = clean(segment.exit?.name) || exit
    }
    if (!legs.length) return []
    return [{source: '高德路线', start: start || legs[0].from, end: end || legs.at(-1).to,
      seconds: Number(transit.duration) || 0, legs, finalWalk: walk, exit}]
  })
}

const offlineText = $('offline-data').content.textContent.trim()
const offline = Boolean(offlineText)
const android = location.origin === 'https://appassets.androidplatform.net' ? window.MetroAndroid : null
let current = null
let photoUrl = ''
let ready = false
let work = false
const picked = {origin: null, destination: null}
const options = $('options')

const network = JSON.parse($('network-data').content.textContent || '[]')
const stations = new Map()

function colorForLine(name) {
  return network.find((line) => line.name.split('/').includes(name))?.color
}

function lineBadge(leg) {
  const badge = element('span', leg.line, 'line-badge')
  if (!/^#[0-9a-f]{6}$/i.test(leg.color)) return badge
  const channels = leg.color.slice(1).match(/../g).map((hex) => parseInt(hex, 16) / 255)
  const linear = channels.map((value) => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
  const luminance = 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
  badge.style.backgroundColor = leg.color
  badge.style.color = luminance > 0.179 ? '#000' : '#fff'
  return badge
}

for (const line of network) {
  for (const [name, x, y, location, pinyin] of line.stops) {
    if (!stations.has(name)) stations.set(name, {name, x, y, location, pinyin, lines: []})
    stations.get(name).lines.push(line)
  }
}

function stationName(value) {
  return clean(value).replace(/[（(]地铁站[)）]$|地铁站$/, '').trim()
}

// 深圳地铁 2026-04-26 导向调整，WorkBuddy 2026-12-02 返修复核。
const outsideTransferSource = 'https://www.sznews.com/news/content/2026-04/28/content_32031368.htm'
const outsideTransfers = {
  红岭南: {lines: ['9号线', '11号线'], advice: '两线需出站，经地面前往另一座车站，重新进站计费。'},
  福田口岸: {lines: ['4号线', '10号线'], advice: '两线需出站，经地面前往另一座车站，重新进站计费。也可在福民站站内换乘。'},
  湖贝: {lines: ['2号线/8号线', '5号线'], advice: '两线需出闸后走地下通道，重新进站计费。也可在黄贝岭站站内换乘。'},
}

function transferLine(line) {
  return line === '2号线' || line === '8号线' ? '2号线/8号线' : line
}

function outOfStationTransfer(station, from, to) {
  const transfer = outsideTransfers[station]
  if (!transfer) return null
  from = transferLine(from)
  to = transferLine(to)
  return from !== to && transfer.lines.includes(from) && transfer.lines.includes(to) ? transfer : null
}

function transferBetween(arriving, departing) {
  const station = stationName(departing.from)
  return stationName(arriving.to) === station ? outOfStationTransfer(station, arriving.line, departing.line) : null
}

function routeByNetwork(origin, destination) {
  // Each graph node is a station on one line. Changing lines has a fixed cost.
  const transferCost = 4
  const byStation = new Map([...stations.keys()].map((name) => [name, []]))
  const byLine = new Map(network.map((line) => [line, line.stops.map(([name], index) => {
    const node = {name, line, index}
    byStation.get(name).push(node)
    return node
  })]))
  const open = new Map(byStation.get(origin.name).map((node) => [node, 0]))
  const settled = new Set()
  const previous = new Map()
  let end
  while (open.size) {
    const [node, cost] = [...open].reduce((best, entry) => entry[1] < best[1] ? entry : best)
    open.delete(node)
    if (node.name === destination.name) {
      end = node
      break
    }
    settled.add(node)
    const along = byLine.get(node.line)
    const neighbors = [along[node.index - 1], along[node.index + 1], ...byStation.get(node.name)]
    for (const next of neighbors) {
      if (!next || settled.has(next)) continue
      if (node.name === next.name && outOfStationTransfer(node.name, node.line.name, next.line.name)) continue
      const distance = cost + (node.line === next.line ? 1 : transferCost)
      if (distance >= (open.get(next) ?? Infinity)) continue
      open.set(next, distance)
      previous.set(next, node)
    }
  }
  if (!end) throw new Error('本地线网中没有连接这两站的路线。')
  const path = []
  for (let node = end; node; node = previous.get(node)) path.push(node)
  path.reverse()
  const legs = []
  let first = path[0]
  for (let index = 1; index <= path.length; index += 1) {
    if (path[index]?.line === first.line) continue
    const last = path[index - 1]
    const forward = last.index > first.index
    const names = first.line.stops.map(([name]) => name)
    const stops = forward ? names.slice(first.index + 1, last.index + 1) :
      names.slice(last.index, first.index).reverse()
    if (stops.length) legs.push({line: first.line.name, from: first.name, to: last.name,
      direction: forward ? names.at(-1) : names[0], opposite: forward ? names[0] : names.at(-1),
      color: first.line.color, stops, complete: true, walk: []})
    first = path[index]
  }
  return {source: '本地线网', stationOnly: true, start: origin.name, end: destination.name,
    seconds: 0, legs, finalWalk: []}
}

const mapDialog = $('station-map')
let mapField = 'origin'
let mapScale = 1
let mapContent

function svgNode(tag, attributes = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value)
  return node
}

function setMapWidth(width, keepCenter = false) {
  const view = $('map-view')
  const prior = mapContent.getAttribute('width') || width
  const x = (view.scrollLeft + view.clientWidth / 2) / prior
  const y = (view.scrollTop + view.clientHeight / 2) / prior
  mapContent.setAttribute('width', width)
  if (keepCenter) {
    view.scrollLeft = x * width - view.clientWidth / 2
    view.scrollTop = y * width - view.clientHeight / 2
  }
}

function renderMap() {
  const filter = $('map-line').value
  const lines = filter ? network.filter((line) => line.name === filter) : network
  const visible = new Map(lines.flatMap((line) => line.stops.map(([name]) => [name, stations.get(name)])))
  const points = lines.flatMap((line) => line.geometry)
  const left = Math.min(...points.map(([x]) => x)) - 48
  const top = Math.min(...points.map(([, y]) => y)) - 42
  const width = Math.max(...points.map(([x]) => x)) - left + 48
  const height = Math.max(...points.map(([, y]) => y)) - top + 42
  mapContent = svgNode('svg', {viewBox: [left, top, width, height].join(' '), 'aria-label': '深圳地铁线路示意图'})
  for (const line of lines) {
    mapContent.append(svgNode('polyline', {points: line.geometry.map((point) => point.join(',')).join(' '),
      fill: 'none', stroke: line.color, 'stroke-width': 5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}))
  }
  for (const station of visible.values()) {
    const selected = Object.values(picked).some((place) => place?.name === station.name)
    const interchange = station.lines.length > 1
    const dot = svgNode('g', {transform: 'translate(' + station.x + ' ' + station.y + ')',
      class: 'map-station', role: 'button', tabindex: 0, 'data-station': station.name,
      'aria-label': station.name + '，' + station.lines.map((line) => line.name).join('、')})
    dot.append(svgNode('circle', {r: selected ? 9 : interchange ? 7 : 5, fill: selected ? '#196849' : '#fff',
      stroke: interchange || selected ? '#152b24' : station.lines[0].color, 'stroke-width': 2.5}))
    const label = svgNode('text', {x: 0, y: -10})
    label.textContent = station.name
    dot.append(label, svgNode('circle', {r: 12, fill: 'transparent'}))
    dot.addEventListener('click', () => chooseMapStation(station))
    dot.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      chooseMapStation(station)
    })
    mapContent.append(dot)
  }
  $('map-view').replaceChildren(mapContent)
  setMapWidth(Math.round((filter ? Math.max(610, width * 0.75) : 1400) * mapScale))
}

function refreshMapPrompt() {
  $('map-prompt').textContent = '请点选' + (mapField === 'origin' ? '起点站' : '终点站')
  $('map-origin').setAttribute('aria-pressed', String(mapField === 'origin'))
  $('map-destination').setAttribute('aria-pressed', String(mapField === 'destination'))
  $('map-origin').textContent = '起点 · ' + (picked.origin?.name || '未选')
  $('map-destination').textContent = '终点 · ' + (picked.destination?.name || '未选')
}

function chooseMapStation(station) {
  const selectedField = mapField
  setStation(selectedField, station)
  if (selectedField === 'origin' && !picked.destination) {
    mapField = 'destination'
    refreshMapPrompt()
    renderMap()
  } else {
    mapDialog.close()
    $(selectedField === 'origin' ? 'destination' : 'plan-button').focus()
  }
}

function openMap(field) {
  mapField = field
  mapScale = 1
  $('map-line').value = ''
  refreshMapPrompt()
  renderMap()
  mapDialog.showModal()
  const view = $('map-view')
  view.scrollLeft = (view.scrollWidth - view.clientWidth) / 2
  view.scrollTop = (view.scrollHeight - view.clientHeight) / 2
}

function initMap() {
  const view = $('map-view')
  let drag
  view.addEventListener('pointerdown', (event) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    if (event.clientX >= view.getBoundingClientRect().left + view.clientWidth ||
        event.clientY >= view.getBoundingClientRect().top + view.clientHeight) return
    drag = {x: event.clientX, y: event.clientY, left: view.scrollLeft, top: view.scrollTop, active: false}
  })
  view.addEventListener('pointermove', (event) => {
    if (!drag || !(event.buttons & 1)) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (!drag.active && Math.hypot(dx, dy) < 6) return
    if (!drag.active) {
      drag.active = true
      view.setPointerCapture(event.pointerId)
      view.classList.add('is-panning')
    }
    view.scrollTo(drag.left - dx, drag.top - dy)
  })
  const finishDrag = () => {
    drag = undefined
    view.classList.remove('is-panning')
  }
  view.addEventListener('pointerup', finishDrag)
  view.addEventListener('pointercancel', finishDrag)
  view.addEventListener('lostpointercapture', finishDrag)
  for (const line of network) $('map-line').append(new Option(line.name, line.name))
  $('map-line').addEventListener('change', () => {
    mapScale = 1
    renderMap()
    $('map-view').scrollTo(0, 0)
  })
  for (const field of ['origin', 'destination']) {
    $('map-' + field).addEventListener('click', () => {
      mapField = field
      refreshMapPrompt()
    })
  }
  for (const [id, factor] of [['map-zoom-in', 1.25], ['map-zoom-out', 0.8]]) {
    $(id).addEventListener('click', () => {
      const next = Math.min(3, Math.max(0.6, mapScale * factor))
      setMapWidth(Math.round(Number(mapContent.getAttribute('width')) * next / mapScale), true)
      mapScale = next
    })
  }
}


async function api(path, data) {
  let request
  if (data !== undefined) {
    const body = JSON.stringify(data)
    request = android ? {headers: {'X-Metro-Request': btoa(String.fromCharCode(...new TextEncoder().encode(body)))}} :
      {method: 'POST', headers: {'Content-Type': 'application/json'}, body}
  }
  const response = await fetch('/api/' + path, request)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error || '请求失败，请重试。')
  return result
}

function status(id, message = '', error = false) {
  const panel = $(id)
  panel.hidden = !message
  panel.textContent = message
  panel.classList.toggle('error', error)
}

function setReady(value) {
  ready = value
  $('clear-amap-key').hidden = !android || !ready
  $('key-open').textContent = ready ? '高德已连接' : '高德设置'
  $('key-open').classList.toggle('is-ready', ready)
}

function showChoices(routes, includeAmap = false) {
  if (!routes.length) throw new Error('高德未返回只含地铁和步行的路线。请更换起点或终点试试。')
  const panel = $('choices')
  panel.replaceChildren(element('h2', '选择路线'))
  for (const route of routes) {
    const stops = route.legs.reduce((count, leg) => count + leg.stops.length, 0)
    const choice = button('', () => startTrip(route), 'soft choice')
    const badges = element('span', '', 'choice-lines')
    for (const leg of route.legs) {
      if (badges.childElementCount) badges.append(element('span', ' → '))
      badges.append(lineBadge(leg))
    }
    choice.append(badges)
    const estimate = route.seconds > 0 ? ' · 高德约 ' + Math.ceil(route.seconds / 60) + ' 分钟' : ' · ' + stops + ' 站'
    const transfers = route.legs.slice(1).map((leg) => leg.from)
    const connection = transfers.length ? '换乘 ' + transfers.length + ' 次（' + transfers.join('、') + '）' : '直达'
    const outside = route.legs.slice(1).some((leg, index) => transferBetween(route.legs[index], leg))
    choice.append(element('small', route.start + ' → ' + route.end + ' · ' + connection + estimate +
      (outside ? ' · 含出站换乘' : '')))
    panel.append(choice)
  }
  if (includeAmap) {
    panel.append(element('p', '本地线网按站数和换乘规划。请留意现场运营和列车方向。', 'route-note'))
    if (ready) {
      const {origin, destination} = picked
      const control = button('查看高德方案', async () => {
        control.disabled = true
        status('plan-status', '正在查询高德方案…')
        try {
          const online = await queryAmap(origin, destination, true)
          if (picked.origin !== origin || picked.destination !== destination || !$('trip').hidden) return
          if (online.length) showChoices([...routes, ...online])
          status('plan-status', online.length ? '' : '高德暂无这两站间的方案，可继续使用本地路线。')
        } catch (error) {
          if (picked.origin === origin && picked.destination === destination) {
            status('plan-status', error.message + ' 可继续使用本地路线。', true)
          }
        } finally {
          control.disabled = false
        }
      }, 'quiet')
      panel.append(control)
    }
  }
  panel.hidden = false
  panel.querySelector('button').focus()
}

function setStation(field, station) {
  picked[field] = station
  $(field).value = station.name
  $(field + '-field').querySelector('.suggestions').hidden = true
  $('choices').hidden = true
  status('plan-status')
}

function lookup(field, focusResult = false) {
  const input = $(field)
  const suggestions = $(field + '-field').querySelector('.suggestions')
  const word = stationName(input.value).toLowerCase().replace(/\s/g, '')
  suggestions.replaceChildren()
  if (!word) {
    suggestions.hidden = true
    if (focusResult) {
      status('plan-status', '请输入站名，或在地图上选站。', true)
      input.focus()
    }
    return
  }
  const matches = [...stations.values()].filter((station) => station.name.includes(word) ||
    station.pinyin.replace(/\s/g, '').includes(word))
  matches.sort((a, b) => Number(b.name === word) - Number(a.name === word) ||
    Number(b.name.startsWith(word)) - Number(a.name.startsWith(word)))
  for (const station of matches.slice(0, 8)) {
    const choice = button(station.name, () => {
      setStation(field, station)
      $(field === 'origin' ? 'destination' : 'plan-button').focus()
    }, 'soft')
    choice.append(element('small', station.lines.map((line) => line.name).join(' · ')))
    suggestions.append(choice)
  }
  suggestions.hidden = !matches.length
  if (!matches.length) status('plan-status', '没有匹配的深圳地铁站，可换个站名或用地图选择。', true)
  if (focusResult) suggestions.querySelector('button')?.focus()
}

function queryRoutes() {
  for (const field of ['origin', 'destination']) {
    if (!picked[field]) {
      const station = stations.get(stationName($(field).value))
      if (!station) return lookup(field, true)
      setStation(field, station)
    }
  }
  const {origin, destination} = picked
  if (origin === destination) throw new Error('起点和终点相同，请更换其中一站。')
  showChoices([routeByNetwork(origin, destination)], true)
  status('plan-status')
}

async function queryAmap(origin, destination, stationOnly = false) {
  if (!ready) {
    $('key-dialog').showModal()
    return []
  }
  const body = {origin: origin.location, destination: destination.location}
  const parse = (data) => {
    const routes = parseRoutes(data, origin.name, destination.name)
    if (!stationOnly) return routes
    return routes.filter((route) => stationName(route.legs[0].from) === origin.name &&
      stationName(route.legs.at(-1).to) === destination.name).map((route) => ({...route, stationOnly}))
  }
  let routes = parse(await api('route', body))
  if (!routes.length) routes = parse(await api('route', {...body, strategy: '2'}))
  return routes
}


function readUri(text) {
  const url = new URL(text)
  if (url.protocol !== 'https:' || url.hostname !== 'uri.amap.com' || url.pathname !== '/navigation') {
    throw new Error('请使用带起终点的高德 URI。App 分享短链目前无法读取，可直接输入起终点。')
  }
  const point = (param) => {
    const [lon, lat, ...name] = (url.searchParams.get(param) || '').split(',')
    if (!lon || !lat || !Number.isFinite(Number(lon)) || !Number.isFinite(Number(lat))) {
      throw new Error('链接缺少有效的起终点坐标。')
    }
    const location = Number(lon).toFixed(6) + ',' + Number(lat).toFixed(6)
    return {name: name.join(',').trim() || location, location}
  }
  return {origin: point('from'), destination: point('to')}
}

async function importRoute(raw) {
  const text = raw.trim().replace(/^\uFEFF/, '')
  if (!text || text.length > 2_000_000) throw new Error('请输入路线链接或小于 2 MB 的 JSON。')
  if (text.startsWith('{')) {
    let data
    try {
      data = JSON.parse(text)
    } catch {
      throw new Error('JSON 格式有误，请复制完整的路线结果。')
    }
    showChoices(parseRoutes(data, '', ''))
    status('plan-status')
    return
  }
  let points
  try {
    points = readUri(text)
  } catch (error) {
    if (error instanceof TypeError) throw new Error('请输入高德路线 URI 或公交路径规划 JSON。')
    throw error
  }
  if (!ready) {
    $('key-dialog').showModal()
    return
  }
  showChoices(await queryAmap(points.origin, points.destination))
  status('plan-status')
}

async function runPlan(action, control) {
  if (work) return
  work = true
  control.disabled = true
  $('choices').hidden = true
  status('plan-status', '正在处理…')
  try {
    await action()
    if ($('plan-status').textContent === '正在处理…') status('plan-status')
  } catch (error) {
    status('plan-status', error.message || '暂时无法完成操作。', true)
    $('plan-status').scrollIntoView({block: 'nearest'})
  } finally {
    work = false
    control.disabled = false
  }
}

function stepsFor(route) {
  return [
    ...route.legs.flatMap((leg, index) => [
      {kind: 'board', leg, index}, {kind: 'ride', leg, index},
    ]),
    ...(route.stationOnly ? [] : [{kind: 'finish'}]),
  ]
}

function startTrip(route) {
  clearPhoto()
  current = {
    route, steps: stepsFor(route), index: 0, paused: false, stopped: false,
    lead: 2, sound: false, vibration: true, stationIndex: -1, alerted: false, reminderAt: 0,
  }
  $('planner').hidden = true
  $('trip').hidden = false
  $('key-open').hidden = true
  status('trip-status')
  renderStep()
}

function showTrip() {
  $('planner').hidden = true
  $('trip').hidden = false
  $('key-open').hidden = true
  renderStep()
}

function showPlanner(keepTrip) {
  if (!keepTrip) {
    current = null
    syncAndroidTrip()
  }
  clearPhoto()
  $('trip').hidden = true
  $('planner').hidden = false
  $('choices').hidden = true
  status('trip-status')
  $('key-open').hidden = false
  $('return-trip').hidden = !current
  $('origin').focus()
}

function clearPhoto() {
  if (photoUrl) URL.revokeObjectURL(photoUrl)
  photoUrl = ''
}

function advance(startTimer = false) {
  clearPhoto()
  current.index += 1
  current.stationIndex = -1
  current.alerted = false
  current.reminderAt = 0
  current.timerMinutes = 0
  current.timerLead = undefined
  const step = current.steps[current.index]
  current.timerSource = ''
  const timetable = android && startTimer === true && step?.kind === 'ride' ? timetableFor(step.leg) : null
  if (timetable) {
    current.timerSource = 'timetable'
    current.timerLead = Math.min(2, Math.max(0, Math.floor((timetable.seconds - 60) / 60)))
    current.reminderAt = Date.now() + (timetable.seconds - current.timerLead * 60) * 1000
  }
  status('trip-status')
  renderStep()
}

function retreat() {
  clearPhoto()
  current.index -= 1
  current.stationIndex = -1
  current.alerted = false
  current.reminderAt = 0
  current.timerMinutes = 0
  current.timerLead = undefined
  status('trip-status')
  renderStep()
}

function setHeading(panel, kicker, title, lead = '', leg) {
  const sign = element('div', '', 'step-sign')
  const action = element('p', '', 'kicker')
  if (leg) action.append(lineBadge(leg))
  action.append(kicker)
  const heading = element('h1', title)
  heading.id = 'step-title'
  heading.tabIndex = -1
  sign.append(action, heading)
  if (lead) sign.append(element('p', lead, 'lead'))
  const body = element('div', '', 'step-body')
  panel.append(sign, body)
  return body
}

function addDetails(panel, label, lines) {
  if (!lines.length) return
  const details = element('details')
  details.append(element('summary', label))
  for (const line of lines) details.append(element('p', line))
  panel.append(details)
}

const stationData = JSON.parse($('station-data').content.textContent)
const rideStorageKey = 'metro-active-trip-v1'

// 2026-12-01 WorkBuddy 换乘站全台账、换乘补充证据，经逐项复核。
const transferLayouts = {
  岗厦北: {
    floors: {'10号线': 'B3', '11号线': 'B2', '14号线': 'B2'},
    levels: [['B2', '南侧：11号线往红岭南、14号线往沙田；北侧：11号线往碧头、14号线下客侧'],
      ['B2', '10号线换乘转换层'], ['B3', '10号线：东侧往双拥街，西侧往福田口岸']],
    paths: [
      [['10号线'], ['11号线', '14号线'], '从 B3 走站台换乘节点，经 B2 转换层前往目标站台。'],
      [['11号线', '14号线'], ['10号线'], '从 B2 按 10 号线目标方向选换乘节点，下到 B3 的对应站台。'],
      [['11号线'], ['14号线'], '往沙田的站台与 11 号线往红岭南同侧；请按站内导向确认。'],
      [['14号线'], ['11号线'], '下车后先确认所在站台及对面的 11 号线方向，按现场导向换乘。'],
      [['2号线/8号线'], ['10号线', '11号线', '14号线'], '上到 2/8 号线站厅，经站厅换乘通道前往目标线路。'],
      [['10号线', '11号线', '14号线'], ['2号线/8号线'], '经站厅换乘通道前往 2/8 号线。'],
    ],
    sources: ['https://jtys.sz.gov.cn/gkmlpt/content/11/11715/post_11715990.html',
      'https://sztrans.huijiwiki.com/wiki/岗厦北站'],
  },
  黄木岗: {
    levels: [['B2', '7号线往太安、14号线往沙田'], ['B3', '7号线往深大丽湖、14号线往岗厦北']],
    platformGroups: [
      ['B2', {'7号线': '太安', '14号线': '沙田'}],
      ['B3', {'7号线': '深大丽湖', '14号线': '岗厦北'}],
    ],
    crossPlatform: '换到另一层的目标站台，可按导向找站台层之间的电梯。',
    sources: ['https://zh.wikipedia.org/wiki/黄木岗站#楼层',
      'https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line7/'],
  },
  大运: {
    floors: {'3号线': '地上三层', '14号线': 'B3', '16号线': 'B3'},
    levels: [['地上三层', '3号线站台'], ['地上二层', '3号线站厅，西侧连接换乘通道'],
      ['B2', '14、16号线站厅'], ['B3', '14、16号线站台 · 两座岛式站台']],
    platformGroups: [
      ['B3', {'14号线': '岗厦北', '16号线': '园山西坑'}],
      ['B3', {'14号线': '沙田', '16号线': '田心'}],
    ],
    crossPlatform: '前往另一座 B3 岛式站台，按目标方向的换乘标识走。',
    paths: [
      [['3号线'], ['14号线', '16号线'], '下到地上二层站厅，经西侧换乘通道前往 14、16 号线。'],
      [['14号线', '16号线'], ['3号线'], '上到 B2 站厅，经西侧换乘通道前往 3 号线。'],
    ],
    sources: ['https://www.szmc.net/SMARTC/upload/file/20200420/1587345784379032473.pdf#page=52',
      'https://zh.wikipedia.org/wiki/大運站#楼层'],
  },
  八卦岭: {
    floors: {'7号线': 'B2', '6号线': 'B3'},
    levels: [['B1', '两线站厅及付费区换乘通道'], ['B2', '7号线站台'], ['B3', '6号线站台']],
    paths: [
      [['7号线'], ['6号线'], '上到 B1，走 7 号线站厅西端的换乘通道，到 6 号线站厅后下楼。'],
      [['6号线'], ['7号线'], '上到 B1，走 6 号线站厅北侧的换乘通道，到 7 号线站厅后下楼。'],
    ],
    sources: ['https://www.szmc.net/szmc_m/shentiejianshe/ditiejianshe/line6erqi/zhandianjieshao4/',
      'https://bkso.baidu.com/item/八卦岭站/22783832'],
  },
  会展中心: {
    floors: {'1号线': 'B2', '4号线': 'B3'},
    levels: [['B1', '站厅'], ['B2', '1号线岛式站台'],
      ['B3', '4号线侧式站台 · 3号台往牛湖、4号台往福田口岸'],
      ['电梯', '往福田口岸的站台与站厅之间需在转换夹层换一次电梯']],
    paths: [
      [['1号线'], ['4号线'], '在 B2 按牛湖或福田口岸方向选对应的扶梯，下到 B3。'],
      [['4号线'], ['1号线'], '从 4 号线站台北端的扶梯上到 B2，换乘 1 号线。'],
    ],
    sources: ['https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line1/',
      'https://zh.wikipedia.org/wiki/会展中心站_(深圳市)'],
  },
  福田: {
    floors: {'2号线/8号线': 'B2', '3号线': 'B3', '11号线': 'B2'},
    levels: [['B1', '站厅'], ['B2', '2/8、11号线站台'], ['B3', '3号线侧式站台']],
    paths: [
      [['2号线/8号线'], ['3号线'], '按福保或坪地六联方向选扶梯，下到 B3 的对应站台。使用电梯时，按站厅的电梯导向换乘。'],
    ],
    sources: ['https://www.chinautc.com/upload/accessorychinautc/201712/20171228102124547909.pdf#page=5',
      'https://www.szmc.net/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line3/',
      'https://mt.sohu.com/20170908/n510442858.shtml'],
  },
  老街: {
    levels: [['上层站台', '1号线往机场东、3号线往福保'], ['下层站台', '1号线往罗湖、3号线往坪地六联']],
    platformGroups: [
      ['上层站台', {'1号线': '机场东', '3号线': '福保'}],
      ['下层站台', {'1号线': '罗湖', '3号线': '坪地六联'}],
    ],
    crossPlatform: '沿站台换乘标识走楼梯或扶梯，换到另一层站台。',
    sources: ['https://zh.wikipedia.org/wiki/老街站_(深圳市)#站台与换乘',
      'https://bkso.baidu.com/item/老街站/2117891'],
  },
  黄贝岭: {
    floors: {'2号线/8号线': 'B2', '5号线': 'B2'},
    levels: [['B1', '站厅'], ['B2', '北侧：2号线往赤湾、5号线往大剧院；南侧：8号线往溪涌、5号线往赤湾']],
    platformGroups: [
      ['B2', {'2号线/8号线': '赤湾', '5号线': '大剧院'}],
      ['B2', {'2号线/8号线': '溪涌', '5号线': '赤湾'}],
    ],
    crossPlatform: '先上 B1 站厅，再下到 B2 的另一座站台。',
    sources: ['https://zh.wikipedia.org/wiki/黄贝岭站', 'https://szmetro.fandom.com/zh/wiki/黄贝岭站'],
  },
  南油: {
    floors: {'9号线': 'B2', '12号线': 'B2'},
    levels: [['B1', '站厅'], ['B2', '9、12号线两座岛式站台']],
    platformGroups: [
      ['B2', {'9号线': '文锦', '12号线': '松岗'}],
      ['B2', {'9号线': '前湾', '12号线': '左炮台东'}],
    ],
    crossPlatform: '先上 B1 站厅，再下到 B2 的另一座站台。',
    sources: ['https://zh.wikipedia.org/wiki/南油站', 'https://bkso.baidu.com/item/南油站/23391212'],
  },
  红树湾南: {
    floors: {'9号线': 'B2', '11号线': 'B2'},
    levels: [['B1', '站厅'], ['B2', '9、11号线两座岛式站台']],
    platformGroups: [
      ['B2', {'9号线': '前湾', '11号线': '碧头'}],
      ['B2', {'9号线': '文锦', '11号线': '红岭南'}],
    ],
    crossPlatform: '先上 B1 站厅，再下到 B2 的另一座站台。',
    sources: ['https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line11/',
      'https://zh.wikipedia.org/wiki/紅樹灣南站'],
  },
  光明城: {
    floors: {'6号线支线': 'B2', '13号线': 'B2'},
    levels: [['B1', '站厅'], ['B2', '6号线支线、13号线两座岛式站台']],
    platformGroups: [
      ['B2', {'6号线支线': '光明城', '13号线': '深圳湾口岸'}],
      ['B2', {'6号线支线': '深理工', '13号线': '李松蓢'}],
    ],
    crossPlatform: '按目标方向的标识前往 B2 的另一座站台。',
    sources: ['https://www.szmc.net/public/cms/public/upload/infor/attach/2020-01-10/1578651417466.pdf#page=61',
      'https://bkso.baidu.com/item/光明城站/50251992'],
  },
  前海湾: {
    floors: {'1号线': 'B2', '5号线': 'B2', '11号线': 'B3'},
    levels: [['B1', '站厅及公共换乘空间'], ['B2', '1、5号线站台'], ['B3', '11号线站台']],
    advice: '经站厅换乘，按目标线路的标识前往。',
    sources: ['https://bkso.baidu.com/item/前海湾站/3136738',
      'https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line11/'],
  },
  大剧院: {
    levels: [['站厅通道', '1号线与 2/8、5号线站厅之间可在付费区内换乘']],
    advice: '沿付费区换乘通道前往目标线路。',
    sources: ['https://zh.wikipedia.org/wiki/大剧院站_(深圳市)#車站結構'],
  },
  后海: {
    levels: [['站厅', '2/8、11、13号线经站厅换乘']],
    advice: '上到站厅，按目标线路走换乘通道。',
    sources: ['https://zh.wikipedia.org/wiki/后海站', 'https://bkso.baidu.com/item/后海站/4470312'],
  },
  深圳北站: {
    levels: [['高架', '4、6号线站台及共用站厅'], ['地下', '5号线站厅与站台']],
    advice: '先到地铁站厅，按目标线路的换乘标识前往。',
    sources: ['https://sztrans.huijiwiki.com/wiki/深圳北站',
      'https://pnr.sz.gov.cn/attachment/1/1442/1442495/10537363.pdf#page=204'],
  },
  福民: {
    floors: {'4号线': 'B2', '7号线': 'B3', '10号线': 'B2'},
    levels: [['B1', '站厅及付费区换乘通道'], ['B2', '4、10号线站台'], ['B3', '7号线站台']],
    advice: '上到 B1，经付费区换乘通道前往目标线路。',
    sources: ['https://zh.wikipedia.org/wiki/福民站', 'https://bkso.baidu.com/item/福民站/2426426'],
  },
  布吉: {
    levels: [['高架', '3号线站台'], ['地下', '5、14号线站台']],
    advice: '沿站厅换乘标识前往目标线路。',
    sources: ['https://wapbaike.baidu.com/item/布吉站/22399692', 'https://sztrans.fandom.com/wiki/布吉站'],
  },
  松岗: {
    floors: {'6号线': 'B3', '11号线': 'B2', '12号线': 'B2'},
    levels: [['B1', '站厅及12号线换乘通道'], ['B2', '11、12号线站台'], ['B3', '6号线站台']],
    paths: [
      [['6号线'], ['11号线'], '走站台间的换乘扶梯或电梯。'],
      [['11号线'], ['6号线'], '走站台间的换乘扶梯或电梯。'],
      [['12号线'], ['6号线', '11号线'], '上到站厅，经换乘通道前往目标线路。'],
      [['6号线', '11号线'], ['12号线'], '上到站厅，经 12 号线换乘通道前往站台。'],
    ],
    sources: ['https://zh.wikipedia.org/wiki/松岗站#轉乘'],
  },
  坪山围: {
    floors: {'14号线': 'B2', '16号线': 'B3'},
    levels: [['B2', '14号线站台'], ['B3', '16号线站台']],
    advice: '按站台上的换乘标识走两线之间的换乘节点。',
    sources: ['https://www.sznews.com/news/content/2022-10/27/content_25422099_7.htm',
      'https://zh.wikipedia.org/wiki/坪山围站'],
  },
  双龙: {
    floors: {'3号线': '地上三层', '16号线': 'B2'},
    levels: [['地上三层', '3号线站台'], ['地上二层', '换乘大厅及联络天桥'], ['B2', '16号线站台']],
    advice: '经地上二层的换乘大厅和天桥前往目标线路。',
    sources: ['https://www.lg.gov.cn/gkmlpt/content/6/6990/post_6990554.html?jump=false',
      'https://bkso.baidu.com/item/双龙站/19403908'],
  },
  // WorkBuddy 第二轮与返修，2026-12-02。冲突楼层仅记录可确认的部分。
  科学馆: {
    floors: {'1号线': 'B2', '6号线': 'B3'},
    advice: '上到站厅，走两线之间的付费区换乘通道。',
    sources: ['https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line1/',
      'https://szmetro.fandom.com/zh/wiki/科学馆站'],
  },
  岗厦: {
    floors: {'1号线': 'B2'},
    advice: '经两线站厅之间的付费区通道换乘。',
    sources: ['https://cn.front-sci.com/index.php/ems/article/download/13805/13542#page=2'],
  },
  购物公园: {
    floors: {'1号线': 'B2', '3号线': 'B3'},
    advice: '上到站厅，走付费区内的换乘通道。',
    sources: ['https://szmetro.fandom.com/zh/wiki/%E8%B4%AD%E7%89%A9%E5%85%AC%E5%9B%AD%E7%AB%99'],
  },
  世界之窗: {
    floors: {'1号线': 'B2', '2号线/8号线': 'B3'},
    advice: '沿站台楼扶梯换乘；前往 2/8 号线时按目标方向选侧式站台。',
    sources: ['https://szmetro.fandom.com/zh/wiki/世界之窗站'],
  },
  深大: {
    floors: {'1号线': 'B2'},
    advice: '经两线站厅之间的付费区通道换乘。',
    sources: ['https://sztranswiki.top/wiki/深大站'],
  },
  桃园: {
    floors: {'1号线': 'B2', '12号线': 'B3'},
    advice: '上到站厅，经付费区换乘。',
    sources: ['https://www.fbrowser.org/wikipedia/zh-hant/桃园站_(深圳市)'],
  },
  宝安中心: {
    floors: {'1号线': 'B2', '5号线': 'B3'},
    advice: '走两线站台间的换乘楼扶梯；前往 5 号线时按目标方向选站台。',
    sources: ['https://www.sz.gov.cn/attachment/0/98/98020/1419001.pdf#page=54',
      'https://zh.wikipedia.org/wiki/宝安中心站'],
  },
  机场东: {
    floors: {'1号线': '地上三层'},
    advice: '经付费区换乘通道，在高架 1 号线与地下 12 号线之间换乘。',
    sources: ['https://www.szmc.net/SMARTC/upload/file/20240722/1721636175462078033.pdf#page=26',
      'https://zh.wikipedia.org/wiki/机场东站_(深圳市)'],
  },
  赤湾: {
    advice: '上到站厅，沿换乘通道前往目标线路。',
    sources: ['https://sztrans.fandom.com/wiki/赤湾站'],
  },
  海上世界: {
    floors: {'2号线/8号线': 'B2', '12号线': 'B2'},
    advice: '上到站厅，沿换乘通道前往目标线路。',
    sources: ['https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line2/',
      'https://www.szmc.net/public/cms/public/upload/infor/attach/2018-01-23/1516688670430.pdf#page=60'],
  },
  科苑: {
    floors: {'2号线/8号线': 'B2', '13号线': 'B3'},
    advice: '沿站台间的换乘节点前往目标线路。',
    sources: ['https://zh.wikipedia.org/wiki/科苑站'],
  },
  安托山: {
    advice: '走两线站台间的换乘楼梯；前往 7 号线时按目标方向选站台。',
    sources: ['https://baike.baidu.com/item/安托山站/4288641'],
  },
  景田: {
    floors: {'2号线/8号线': 'B2', '9号线': 'B3'},
    advice: '走两线站台间的换乘节点。前往 2/8 号线时，往溪涌走南侧、往赤湾走北侧楼扶梯。',
    sources: ['https://bkso.baidu.com/item/景田站/4458986'],
  },
  市民中心: {
    floors: {'4号线': 'B3'},
    advice: '上到站厅，沿付费区换乘通道前往目标线路。',
    sources: ['https://sztrans.fandom.com/wiki/市民中心站'],
  },
  华强北: {
    floors: {'2号线/8号线': 'B2', '7号线': 'B3'},
    advice: '经两线站厅之间的付费区通道换乘。',
    sources: ['https://szmetro.fandom.com/zh/wiki/华强北站',
      'https://baike.baidu.com/item/华强北站/4289051'],
  },
  石厦: {
    floors: {'3号线': 'B2', '7号线': 'B3'},
    paths: [
      [['3号线'], ['7号线'], '从 3 号线站台南端的换乘节点下到 7 号线。'],
      [['7号线'], ['3号线'], '从 7 号线站台中部的换乘节点上到 3 号线。'],
    ],
    sources: ['https://zwgl.csust.edu.cn/zwgl/article/pdf/201906034#page=2',
      'https://zh.wikipedia.org/wiki/石厦站'],
  },
  少年宫: {
    advice: '上到站厅，走付费区换乘通道。',
    sources: ['https://szmetro.fandom.com/zh/wiki/少年宫站'],
  },
  莲花村: {
    floors: {'3号线': 'B2', '10号线': 'B3'},
    advice: '经站台间的换乘节点前往目标线路；换 10 号线时按方向选站台。',
    sources: ['https://szmetro.fandom.com/zh/wiki/莲花村站'],
  },
  华新: {
    floors: {'3号线': 'B2', '7号线': 'B3'},
    advice: '走两线站台间的换乘节点，也可经站厅换乘。',
    sources: ['https://sztrans.fandom.com/wiki/%E5%8D%8E%E6%96%B0%E7%AB%99'],
  },
  通新岭: {
    floors: {'3号线': 'B2', '6号线': 'B3'},
    advice: '上到站厅，经两线站厅之间的换乘通道前往目标站台。',
    sources: ['https://zh.wikipedia.org/wiki/通新岭站',
      'https://szmetro.fandom.com/zh/wiki/通新岭站'],
  },
  红岭: {
    floors: {'3号线': 'B2', '9号线': 'B3'},
    advice: '上到站厅，经两线站厅之间的付费区换乘通道前往目标线路。',
    sources: ['https://szmetro.fandom.com/zh/wiki/红岭站'],
  },
  田贝: {
    floors: {'3号线': 'B2', '7号线': 'B3'},
    advice: '经站台间的换乘节点前往目标线路。',
    sources: ['https://wapbaike.baidu.com/view/6036738.htm'],
  },
  上梅林: {
    floors: {'4号线': 'B2'},
    paths: [
      [['4号线'], ['9号线'], '从 4 号线站台南端进入换乘通道，前往 9 号线站厅。'],
      [['9号线'], ['4号线'], '从 9 号线站厅走站内换乘通道，按导向前往 4 号线站台。'],
    ],
    sources: ['https://www.sz.gov.cn/hdjlpt/detail?pid=2591448',
      'https://sztrans.fandom.com/wiki/上梅林站'],
  },
  红山: {
    floors: {'4号线': '地上三层', '6号线': '地上三层'},
    advice: '下到站厅，经付费区通道前往目标线路。',
    sources: ['https://sztrans.fandom.com/wiki/红山站'],
  },
  前湾: {
    floors: {'5号线': 'B3', '9号线': 'B2'},
    advice: '沿两线站台间的换乘节点前往目标线路。',
    sources: ['https://sztrans.fandom.com/wiki/前湾站',
      'https://baike.baidu.com/item/深圳地铁前湾站/23784434'],
  },
  灵芝: {
    floors: {'5号线': 'B2', '12号线': 'B3'},
    advice: '走两线站台间的换乘节点；换 12 号线时按方向选站台。',
    sources: ['https://baike.baidu.com/item/灵芝站/4897499'],
  },
  留仙洞: {
    floors: {'5号线': 'B2'},
    advice: '上到站厅，按目标线路的站内换乘标识走。',
    sources: ['https://www.sznews.com/news/content/2026-07/29/content_32135730.htm',
      'https://zh.wikipedia.org/wiki/留仙洞站'],
  },
  西丽: {
    advice: '沿两线站台间的换乘节点前往目标线路。',
    sources: ['https://szmetro.fandom.com/zh/wiki/西丽站'],
  },
  五和: {
    floors: {'5号线': 'B2', '10号线': 'B3'},
    advice: '走站台间的换乘通道，也可经共用站厅换乘。',
    sources: ['https://baike.baidu.com/item/%E4%BA%94%E5%92%8C%E7%AB%99/8502432'],
  },
  太安: {
    floors: {'5号线': 'B2', '7号线': 'B3'},
    advice: '沿站台间的换乘楼梯或扶梯前往目标线路。',
    sources: ['https://sztranswiki.top/wiki/%E5%A4%AA%E5%AE%89%E7%AB%99'],
  },
  公明广场: {
    floors: {'13号线': 'B3'},
    advice: '经两线站厅之间的换乘通道前往目标线路。',
    sources: ['https://static.nfnews.com/content/202606/27/c12570406.html'],
  },
  光明: {
    floors: {'6号线': '地上三层', '6号线支线': '地上三层'},
    advice: '下到站厅，经付费区前往另一条线的站台。',
    sources: ['https://www.szmc.net/public/cms/public/upload/infor/attach/2018-02-24/1519442359039.pdf#page=22',
      'https://zh.wikipedia.org/wiki/光明站_(深圳市)'],
  },
  凤凰城: {
    floors: {'6号线': '地上三层', '13号线': 'B2'},
    advice: '经两线站厅之间的付费区换乘通道前往目标线路。',
    sources: ['https://sztranswiki.top/wiki/凤凰城站'],
  },
  上屋: {
    floors: {'6号线': '地上三层', '13号线': 'B2'},
    advice: '经两线站厅之间的付费区换乘通道前往目标线路。',
    sources: ['https://szmetro.fandom.com/zh/wiki/上屋站'],
  },
  银湖: {
    floors: {'6号线': 'B3', '9号线': 'B2'},
    advice: '沿两线站台间的换乘节点前往目标线路。',
    sources: ['https://baike.baidu.com/item/%E9%93%B6%E6%B9%96%E7%AB%99/16603815'],
  },
  华强南: {
    floors: {'7号线': 'B2', '11号线': 'B3'},
    advice: '经两线站厅之间的付费区换乘通道前往目标线路。',
    sources: ['https://baike.baidu.com/item/华强南站'],
  },
  红岭北: {
    floors: {'7号线': 'B3', '9号线': 'B2'},
    advice: '走两线站台间的换乘节点；换 9 号线时先按方向选站台。',
    sources: ['https://zh.wikipedia.org/wiki/红岭北站',
      'https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line7/'],
  },
  粤海门: {
    floors: {'9号线': 'B2', '13号线': 'B3'},
    advice: '沿两线站台间的换乘节点前往目标线路。',
    sources: ['https://sztranswiki.top/wiki/粤海门站'],
  },
  孖岭: {
    floors: {'9号线': 'B2'},
    advice: '上到本站线路的站厅，经付费区换乘通道前往另一线。',
    sources: ['https://sztrans.fandom.com/wiki/%E5%AD%96%E5%B2%AD%E7%AB%99'],
  },
  福永: {
    floors: {'11号线': 'B2', '12号线': 'B3'},
    advice: '上到站厅，走两线之间的换乘通道。',
    sources: ['https://baike.baidu.com/item/福永站/15455712'],
  },
  机场北: {
    floors: {'11号线': 'B2', '20号线': 'B3'},
    advice: '通过站厅的付费区换乘通道前往目标线路。',
    sources: ['https://www.szmc.net/szmc_m/shentieyunying/yunyingzixun/wuzhangaichengchezhinan/line11/',
      'https://zh.wikipedia.org/wiki/机场北站_(深圳市)'],
  },
  南山: {
    advice: '沿站内换乘标识前往目标线路；换 12 号线时注意选择方向。',
    sources: ['https://sztrans.fandom.com/wiki/南山站',
      'https://baike.baidu.com/item/南山站/19847746'],
  },
  国展北: {
    floors: {'12号线': 'B2', '20号线': 'B2'},
    advice: '上到 B1 共用站厅，再下到目标线路站台。',
    sources: ['https://zh.wikipedia.org/wiki/国展北站'],
  },
  国展: {
    floors: {'12号线': 'B2', '20号线': 'B2'},
    advice: '上到 B1 共用站厅，再下到目标线路站台。',
    sources: ['https://zh.wikipedia.org/wiki/国展站_(深圳市)'],
  },
}

const cheGongMiaoTransfer = {
  fromLine: '7号线',
  toLine: '9号线',
  floors: {'7号线': 'B3', '9号线': 'B3'},
  levels: [['B2', '7、9号线 · 换乘转换层'], ['B3', '7、9号线 · 站台层']],
  // WorkBuddy 三站换乘证据 evidence.md，2026-12-01 修订，车公庙 7/9 号线站台配对表。
  pairs: [
    ['太安', '文锦', '同台换乘，前往对面站台。'],
    ['太安', '前湾', '从 B3 上到 B2 转换层，再下到 B3 的目标站台。'],
    ['深大丽湖', '前湾', '同台换乘，前往对面站台。'],
    ['深大丽湖', '文锦', '从 B3 上到 B2 转换层，再下到 B3 的目标站台。'],
  ],
  sources: ['https://sztrans.fandom.com/wiki/%E8%BD%A6%E5%85%AC%E5%BA%99%E7%AB%99',
    'https://jtys.sz.gov.cn/jtzx/wycx/dtcx/dtxl/content/post_12601089.html',
    'https://www.chinautc.com/upload/accessorychinautc/201712/20171228102124547909.pdf#page=5'],
}

function addTransferLayout(panel, arriving, departing) {
  const station = stationName(departing.from)
  const layout = station === '车公庙' && arriving.line === cheGongMiaoTransfer.fromLine &&
    departing.line === cheGongMiaoTransfer.toLine ? cheGongMiaoTransfer : transferLayouts[station]
  const outside = transferBetween(arriving, departing)
  const guide = element('section', '', 'transfer-layout')
  guide.append(element('h2', outside ? '出站换乘' : '换乘空间'))
  const platformGroup = (leg) => layout?.platformGroups?.find(([, directions]) =>
    directions[transferLine(leg.line)] === stationName(leg.direction))
  const fromGroup = platformGroup(arriving)
  const toGroup = platformGroup(departing)
  const platforms = element('dl', '', 'transfer-platforms')
  for (const [label, leg, group] of [['下车站台', arriving, fromGroup], ['要去的站台', departing, toGroup]]) {
    const floor = group?.[0] || layout?.floors?.[transferLine(leg.line)]
    const direction = leg.direction ? ' · 往 ' + leg.direction : ''
    platforms.append(element('dt', label), element('dd', leg.line + direction + ' · ' + (floor || '楼层待核实')))
  }
  guide.append(platforms)

  const pair = layout?.pairs?.find(([from, to]) =>
    from === stationName(arriving.direction) && to === stationName(departing.direction))
  const path = layout?.paths?.find(([from, to]) => from.includes(transferLine(arriving.line)) && to.includes(transferLine(departing.line)))
  let advice = outside?.advice || pair?.[2] || path?.[2] || layout?.advice || '站台对面关系待核实，请核对线路和方向。'
  if (!outside && transferLine(arriving.line) !== transferLine(departing.line) && fromGroup && toGroup) {
    advice = fromGroup === toGroup ? '同台换乘，前往对面站台。' : layout.crossPlatform
  }
  guide.append(element('p', advice, 'transfer-advice'))

  if (layout?.levels?.length) {
    const levels = element('dl', '', 'transfer-levels')
    for (const [level, description] of layout.levels) {
      levels.append(element('dt', level), element('dd', description))
    }
    guide.append(levels)
  }
  const links = outside ? [outsideTransferSource] : layout?.sources
  if (links?.length) {
    const sources = element('div', '', 'station-links')
    links.forEach((href, index) => {
      const link = element('a', index ? '补充资料 ↗' : outside ? '换乘安排来源 ↗' : '布局来源 ↗')
      link.href = href
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      sources.append(link)
    })
    guide.append(sources)
  }
  panel.append(guide)
}

function addStationGuide(panel, name, leg, arriving) {
  const station = stationName(name)
  const sources = stationData.stations[station] || {}
  const rows = Object.entries(sources)
  const curated = stationData.curated[station]
  const lines = stations.get(station)?.lines.map((line) => line.name) || Object.keys(sources)
  const guide = element('section', '', 'station-guide')
  const addReference = (container, label, url) => {
    const link = element('a', label)
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    container.append(link)
  }
  guide.append(element('h2', station + ' · 站内信息'))
  if (lines.length) guide.append(element('p', '本站线路 · ' + lines.join('、')))
  if (arriving && leg) {
    if (!transferBetween(arriving, leg)) {
      guide.append(element('p', '从 ' + arriving.line + ' 下车后，跟随 ' + leg.line +
        (leg.direction ? '「往 ' + leg.direction + '」' : '') + '的换乘标识。', 'station-transfer'))
    }
    for (const instruction of leg.walk.slice(0, 2)) {
      guide.append(element('p', '高德步行指引 · ' + instruction))
    }
  }
  const official = rows.filter(([line]) => leg?.line.split('/').includes(line))
  const exits = [...new Set(rows.flatMap(([, row]) => row.exits))]
  if (exits.length) guide.append(element('p', '站厅到站外电梯 · ' + exits.join('、') + ' 口'))
  if (curated) {
    guide.append(element('p', curated.guide))
  } else if (official.length) {
    const places = [...new Set(official.flatMap(([, row]) => row.platform)
      .filter(([line, , direction]) => (!line || leg.line.includes(line)) && (!direction || direction === leg.direction))
      .map(([, position, direction]) => [direction ? direction + '方向' : '', '付费区' + position].join(' ').trim()))]
    if (places.length) guide.append(element('p', '站台电梯 · ' + places.join('；')))
    if (official.some(([, row]) => row.transferLift)) {
      guide.append(element('p', '官网列有换乘通道的电梯信息，详细位置见下方原表。'))
    }
  }
  const toilets = [...new Set(rows.flatMap(([, row]) => row.toilets))]
  if (toilets.length) guide.append(element('p', '无障碍卫生间 · ' + toilets.join('、') + ' 口附近'))
  else if (rows.some(([, row]) => row.accessibleToilet)) guide.append(element('p', '无障碍卫生间 · 位置见官网原表'))
  if (rows.length) {
    const refs = element('div', '', 'station-links')
    const sourceLines = new Set([...(curated?.lines || []), ...official.map(([line]) => line)])
    if (!sourceLines.size) sourceLines.add(rows[0][0])
    for (const line of sourceLines) {
      addReference(refs, line + '官方指南 ↗', stationData.links[line])
    }
    guide.append(refs, element('small', '官网资料查阅于 ' + stationData.date + '。楼层和具体通道请核对现场标识。'))
  } else {
    guide.append(element('p', '本地暂未收录本站设施资料。请按站内标识行走。'))
  }
  const operatorLines = lines.filter((line) => line === '4号线' || line === '13号线')
  if (operatorLines.length) {
    const refs = element('div', '', 'station-links')
    for (const line of operatorLines) {
      const number = line.replace('号线', '')
      addReference(refs, line + '港铁（深圳）车站查询 ↗',
        'https://www.mtrsz.com.cn/frontend/default/src/channel/line_introduce_' + number + 'Line.html')
    }
    guide.append(refs)
  }
  panel.append(guide)
}

// Only directional, adjacent intervals with agreeing published first/last differences.
const rideTimetables = JSON.parse($('timing-data').content.textContent)

function timetableFor(leg, stationIndex = -1, gaps = []) {
  if (!leg.complete) return null
  const line = ['2号线', '8号线'].includes(leg.line) ? '2号线/8号线' : leg.line
  const table = rideTimetables.lines[line]
  if (!table) return null
  const names = [leg.from, ...leg.stops].slice(stationIndex + 1).map(stationName)
  const direction = table.stops.indexOf(stationName(leg.direction))
  const start = table.stops.indexOf(names[0])
  const end = table.stops.indexOf(names.at(-1))
  if (direction < 0 || start < 0 || end < 0 || start === end) return null
  const step = Math.sign(end - start)
  if ((direction - end) * step < 0) return null
  const segments = []
  for (let index = 1; index < names.length; index += 1) {
    const from = table.stops.indexOf(names[index - 1])
    const to = table.stops.indexOf(names[index])
    const edge = table.edges[from + ':' + to]
    if (from < 0 || to !== from + step || !edge) {
      gaps.push(names[index - 1] + ' → ' + names[index])
    } else {
      segments.push({from: names[index - 1], to: names[index], seconds: edge[0], source: edge[1]})
    }
  }
  if (gaps.length) return null
  const sources = [...new Set(segments.map((interval) => interval.source))].map((id) => rideTimetables.sources[id])
  return {segments, sources, seconds: segments.reduce((total, interval) => total + interval.seconds, 0)}
}

function durationText(seconds) {
  const minutes = Math.floor(seconds / 60)
  const remainder = seconds % 60
  if (!minutes) return remainder + ' 秒'
  return minutes + (remainder ? ' 分 ' + remainder + ' 秒' : ' 分钟')
}

async function referenceAmapDuration(leg, stationIndex) {
  const start = stationIndex < 0 ? leg.from : leg.stops[stationIndex]
  const origin = stations.get(stationName(start))
  const destination = stations.get(stationName(leg.to))
  if (!origin || !destination) return 0
  const data = await api('route', {origin: origin.location, destination: destination.location})
  const route = parseRoutes(data, start, leg.to).find(({legs}) => {
    const [candidate] = legs
    if (legs.length !== 1 || !candidate.seconds || candidate.line !== leg.line ||
        stationName(candidate.from) !== origin.name || stationName(candidate.to) !== destination.name) return false
    if (leg.direction && candidate.direction !== leg.direction) return false
    return !leg.complete || (candidate.complete &&
      candidate.stops.map(stationName).join('|') === leg.stops.slice(stationIndex + 1).map(stationName).join('|'))
  })
  return route?.legs[0].seconds || 0
}

function nativeTripInfo() {
  if (!current || current.paused || current.stopped) return {}
  const step = current.steps[current.index]
  if (step?.kind === 'board') {
    return {title: (step.index ? '换乘 ' : '乘坐 ') + step.leg.line,
      subtitle: step.leg.from + (step.leg.direction ? ' · 往 ' + step.leg.direction + ' 方向' : ' · 请核对方向')}
  }
  if (step?.kind === 'ride') {
    const arrived = step.leg.complete && current.stationIndex === step.leg.stops.length - 1
    if (step.leg.complete && current.stationIndex >= step.leg.stops.length) {
      const station = rideStationNames(step.leg)[current.stationIndex + 1]
      return {title: '已过下车站 ' + step.leg.to, subtitle: station ? '你标记在 ' + station : '打开应用核对站点'}
    }
    return {title: step.leg.line + ' · ' + step.leg.to + ' 下车', station: step.leg.to,
      subtitle: arrived ? '已确认到站，请下车' : '以车内报站为准', deadline: current.reminderAt || 0}
  }
  if (step?.kind === 'finish') return {title: '出站', subtitle: '前往 ' + current.route.end}
  return {}
}

function syncAndroidTrip() {
  if (!android) return
  const info = nativeTripInfo()
  android.syncTrip(JSON.stringify(info))
  try {
    if (current?.steps[current.index] && !current.stopped) {
      const {steps, ...state} = current
      localStorage.setItem(rideStorageKey, JSON.stringify({...state, savedAt: Date.now()}))
    } else {
      localStorage.removeItem(rideStorageKey)
    }
  } catch {
    // The running trip is still available if storage is disabled.
  }
  updateTimerDisplay()
}

function restoreAndroidTrip() {
  if (!android) return
  try {
    const state = JSON.parse(localStorage.getItem(rideStorageKey))
    if (state && Array.isArray(state.route?.legs) && Date.now() - state.savedAt < 6 * 60 * 60 * 1000) {
      const steps = stepsFor(state.route)
      if (Number.isInteger(state.index) && steps[state.index]) {
        current = {...state, steps}
        if (!current.timerSource) {
          current.reminderAt = 0
          current.timerMinutes = 0
          current.timerLead = undefined
        }
        showTrip()
        return
      }
    }
  } catch {
    // A malformed saved trip can be replaced by a new trip.
  }
  syncAndroidTrip()
}

function updateTimerDisplay() {
  const now = Date.now()
  const info = nativeTripInfo()
  const deadline = info.deadline || 0
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000))
  const clock = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  const text = deadline ? (seconds ? '预计 ' + clock + ' 后提醒' : '预计接近下车站，请听报站') : '计时提醒未设置'
  if ($('ride-countdown')) {
    $('ride-countdown').textContent = text
    $('ride-countdown').classList.toggle('timer-due', Boolean(deadline && !seconds))
  }
  if (!$('mini-ride').hidden) {
    $('mini-title').textContent = info.title || '地铁单步导航'
    $('mini-info').textContent = deadline ? text : (info.subtitle || '打开应用继续')
  }
}

function updateReminderAccess() {
  if (!android || !$('timer-access')) return
  const notification = android.notificationsEnabled()
  const exact = android.exactAlarmEnabled()
  $('notification-access').hidden = notification
  $('exact-access').hidden = exact
  $('timer-access').hidden = notification && exact
  $('timer-access-note').textContent = !notification ? '允许系统通知才能收到后台提醒。' :
    '精确闹钟权限关闭，离开应用后可能只能收到通知。'
}

let pendingAmapLookup

function addRideTimer(panel, leg, remaining) {
  if (!android || remaining === 0) return
  const timer = element('section', '', 'ride-timer')
  const heading = element('h2', '预计到站提醒')
  const countdown = element('p', '', 'ride-countdown')
  countdown.id = 'ride-countdown'
  const details = element('details')
  details.id = 'ride-timer-settings'
  const inputs = element('div', '', 'timer-inputs')
  const makeNumber = (id, text, min, max, value) => {
    const label = element('label', text)
    const input = element('input')
    input.type = 'number'
    input.required = true
    input.id = id
    input.min = String(min)
    input.max = String(max)
    input.step = '1'
    input.inputMode = 'numeric'
    input.value = String(value)
    label.append(input)
    inputs.append(label)
    return input
  }
  const stationIndex = current.stationIndex
  const gaps = []
  const timetable = timetableFor(leg, stationIndex, gaps)
  const amapSeconds = stationIndex < 0 ? leg.seconds || 0 : 0
  const initial = current.timerMinutes || Math.min(180, Math.ceil((timetable?.seconds || amapSeconds) / 60)) || ''
  const minutes = makeNumber('timer-minutes', '还需乘车（分钟）', 1, 180, initial)
  const lead = makeNumber('timer-early', '提前（分钟）', 0, 30,
    current.timerLead ?? (initial ? Math.min(2, initial - 1) : 2))
  const firstGap = gaps.length ? '缺少 ' + gaps[0] + (gaps.length > 1 ? ' 等区间的数据。' : ' 的区间数据。') : ''
  const provenance = element('p', timetable ? '官网时刻表推算 · ' +
    (timetable.sources.some((source) => source.minute) ? '约 ' : '') + durationText(timetable.seconds) :
    firstGap + '可查高德参考车程，或输入剩余分钟。', 'timing-source')
  timer.append(heading, countdown, provenance)
  if (timetable) {
    const segments = element('details')
    segments.append(element('summary', '相邻站用时'), ...timetable.segments.map((segment) =>
      element('p', segment.from + ' → ' + segment.to + ' · ' + durationText(segment.seconds))))
    const links = element('div', '', 'station-links')
    for (const source of timetable.sources) {
      const link = element('a', '深圳地铁 ' + source.label + '时刻表 ↗')
      link.href = source.url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      links.append(link)
    }
    segments.append(links)
    timer.append(segments)
  }
  details.append(element('summary', '设置或调整计时'),
    element('p', '车程为估算，实际到站以车内报站为准。'))
  const reference = element('p', amapSeconds ? '高德开放平台参考值 · ' + durationText(amapSeconds) + '。' : '',
    'timing-source')
  reference.setAttribute('role', 'status')
  if (!offline) {
    const lookup = button('查询高德参考车程', async () => {
      lookup.disabled = true
      try {
        if (!ready) {
          const result = await api('status')
          setReady(Boolean(result.configured))
        }
        if (!lookup.isConnected) return
        if (!ready) {
          pendingAmapLookup = () => { if (lookup.isConnected) lookup.click() }
          $('key-dialog').showModal()
          return
        }
        reference.textContent = '正在查询高德车程…'
        const seconds = await referenceAmapDuration(leg, stationIndex)
        if (!lookup.isConnected) return
        reference.textContent = seconds ? '高德开放平台参考值 · ' + durationText(seconds) +
          '。请确认后计时。' : '高德未找到匹配车程，请手动输入。'
        if (seconds && !timetable && !minutes.value) {
          minutes.value = String(Math.min(180, Math.ceil(seconds / 60)))
          if (Number(lead.value) >= Number(minutes.value)) lead.value = String(Number(minutes.value) - 1)
        }
      } catch (error) {
        if (lookup.isConnected) reference.textContent = error.message || '暂时无法取得高德车程，请手动输入。'
      } finally {
        lookup.disabled = false
      }
    }, 'quiet')
    timer.append(lookup, reference)
  } else if (amapSeconds) {
    timer.append(reference)
  }
  const actions = element('div', '', 'actions')
  actions.append(button('从现在开始计时', () => {
    if (!minutes.reportValidity() || !lead.reportValidity()) return
    if (lead.valueAsNumber >= minutes.valueAsNumber) {
      status('trip-status', '提前量必须小于剩余车程。', true)
      return
    }
    current.timerSource = 'manual'
    current.timerMinutes = minutes.valueAsNumber
    current.timerLead = lead.valueAsNumber
    current.reminderAt = Date.now() + (current.timerMinutes - current.timerLead) * 60_000
    syncAndroidTrip()
    updateReminderAccess()
    if (!android.notificationsEnabled()) android.requestRideNotifications()
    status('trip-status', '提醒已按新的车程计时。')
  }), button('关闭计时', () => {
    current.reminderAt = 0
    syncAndroidTrip()
    status('trip-status', '计时提醒已关闭。')
  }, 'quiet'))
  details.append(inputs, actions)
  details.open = !current.reminderAt
  const access = element('div', '', 'timer-access')
  access.id = 'timer-access'
  const note = element('p')
  note.id = 'timer-access-note'
  const notice = button('开启通知', () => android.openNotificationSettings(), 'quiet')
  notice.id = 'notification-access'
  const exact = button('开启精确闹钟', () => android.openExactAlarmSettings(), 'quiet')
  exact.id = 'exact-access'
  access.append(note, notice, exact)
  const alarmActions = element('div', '', 'actions')
  alarmActions.append(button('试听闹铃', () => android.previewAlarm(), 'quiet'),
    button('停止响铃', () => android.stopAlarm(), 'quiet'))
  timer.append(access, details, alarmActions)
  panel.append(timer)
}

function beginRide() {
  advance(true)
  if (android && !android.notificationsEnabled()) android.requestRideNotifications()
}


function boarding(card, step) {
  const {leg, index} = step
  const title = index ? '换乘 ' + leg.line : '乘坐 ' + leg.line
  const lead = leg.direction ? '往 ' + leg.direction + ' 方向' :
    leg.complete ? '看站台屏，确认下一站是 ' + leg.stops[0] : '方向数据缺失，请在站内核对列车停站。'
  const panel = setHeading(card, index ? '在 ' + leg.from + ' 换乘' : '到 ' + leg.from + ' 上车', title, lead, leg)
  if (index) addTransferLayout(panel, current.route.legs[index - 1], leg)
  panel.append(element('p', '在 ' + leg.to + ' 下车。'))
  panel.append(button('我已上车', beginRide, 'primary'))
  addStationGuide(panel, leg.from, leg, current.route.legs[index - 1])
  const details = element('details')
  details.append(element('summary', '核对站内标识'))
  details.append(element('p', '把站牌的线路和方向与上方提示对照。'))
  const seen = element('select')
  seen.setAttribute('aria-label', '你看到的线路和方向')
  seen.append(new Option('选择你看到的标识', ''))
  if (leg.direction) seen.append(new Option(leg.line + ' · 往 ' + leg.direction, 'ok'))
  if (leg.opposite && leg.opposite !== leg.direction) {
    seen.append(new Option(leg.line + ' · 往 ' + leg.opposite, 'opposite'))
  }
  seen.append(new Option('其他线路或方向', 'other'))
  seen.addEventListener('change', () => {
    if (!seen.value) return status('trip-status')
    if (seen.value === 'ok') return status('trip-status', '已核对，可以等车。')
    status('trip-status', '和路线预期不一致。请查看其他站台或重新规划。', true)
  })
  details.append(seen)
  details.append(button('标识不一致', () => {
    status('trip-status', '停在当前步骤。请查看对侧站台或其他方向的标识，也可从行程选项重新规划。', true)
  }))
  const photo = element('input')
  photo.type = 'file'
  photo.accept = 'image/*'
  photo.setAttribute('capture', 'environment')
  photo.id = 'station-photo'
  const label = element('label', '拍摄或选取站牌照片')
  label.htmlFor = photo.id
  const preview = element('img', '', 'photos')
  preview.alt = '用于对照的站牌照片'
  preview.hidden = !photoUrl
  if (photoUrl) preview.src = photoUrl
  photo.addEventListener('change', () => {
    clearPhoto()
    preview.removeAttribute('src')
    preview.hidden = true
    const file = photo.files[0]
    if (!file) return
    if (!file.type.startsWith('image/') || file.size > 20_000_000) {
      status('trip-status', '请选择小于 20 MB 的图片。', true)
      return
    }
    photoUrl = URL.createObjectURL(file)
    preview.src = photoUrl
    preview.hidden = false
  })
  details.append(label, photo, preview, element('small', '照片只用于本页目视核对。'))
  panel.append(details)
  addDetails(panel, index ? '查看换乘步行指引' : '查看进站步行指引',
    [...leg.walk, ...(leg.entrance ? ['高德建议入口 ' + leg.entrance] : [])])

}

let audioContext

function playAlert() {
  if (current.vibration && typeof navigator.vibrate === 'function') navigator.vibrate([220, 100, 260])
  if (current.sound && audioContext?.state === 'running') {
    const tone = audioContext.createOscillator()
    const gain = audioContext.createGain()
    gain.gain.value = 0.12
    tone.frequency.value = 740
    tone.connect(gain).connect(audioContext.destination)
    tone.start()
    tone.stop(audioContext.currentTime + 0.32)
  }
}

function rideStationNames(leg) {
  const planned = [leg.from, ...leg.stops].map(stationName)
  const line = network.find((entry) => entry.name === leg.line || entry.name.split('/').includes(leg.line))
  if (!line) return planned
  const names = line.stops.map(([name]) => name)
  const start = names.indexOf(planned[0])
  const end = names.indexOf(planned.at(-1))
  const terminal = names.indexOf(stationName(leg.direction))
  const direction = Math.sign(end - start)
  if (start < 0 || end < 0 || terminal < 0 || !direction ||
      (terminal - end) * direction < 0 ||
      !planned.every((name, index) => names[start + index * direction] === name)) return planned
  const after = []
  for (let index = end + direction; (terminal - index) * direction >= 0 && after.length < 2; index += direction) {
    after.push(names[index])
  }
  return [...planned, ...after]
}

const rideStripObserver = typeof ResizeObserver === 'function' ?
  new ResizeObserver(([entry]) => layoutRideStrip(entry.target, entry.contentRect.width)) : null

function layoutRideStrip(track, width) {
  const count = track.children.length
  const columns = Math.max(1, Math.min(count, Math.floor(width / 62)))
  if (Number(track.dataset.columns) === columns) return
  track.dataset.columns = columns
  track.style.setProperty('--ride-columns', columns)
  for (const [index, item] of Array.from(track.children).entries()) {
    const row = Math.floor(index / columns)
    const offset = index % columns
    const reverse = row % 2 === 1
    item.style.gridColumn = reverse ? columns - offset : offset + 1
    item.style.gridRow = row + 1
    if (index === count - 1) item.dataset.link = ''
    else if (columns === 1) item.dataset.link = 'down'
    else if (offset === columns - 1) item.dataset.link = reverse ? 'turn-left' : 'turn-right'
    else item.dataset.link = reverse ? 'left' : 'right'
  }
}

function addRideStrip(panel, leg, names) {
  const section = element('section', '', 'ride-strip')
  const heading = element('h2', '点选当前站')
  heading.id = 'ride-strip-label'
  const track = element('ol', '', 'ride-strip-track')
  track.setAttribute('aria-labelledby', heading.id)
  track.style.setProperty('--ride-line', /^#[0-9a-f]{6}$/i.test(leg.color) ? leg.color : 'var(--green)')
  const last = leg.stops.length - 1
  names.forEach((name, offset) => {
    const index = offset - 1
    const item = element('li')
    if (index < current.stationIndex) item.setAttribute('data-passed', '')
    if (index >= last) item.setAttribute('data-after', '')
    const control = button('', () => {
      if (index === current.stationIndex) return
      const record = () => {
        current.stationIndex = index
        current.timerMinutes = 0
        const remaining = last - index
        if (remaining <= 0) current.reminderAt = 0
        if (remaining > current.lead || remaining < 0) current.alerted = false
        if (!current.alerted && current.lead > 0 && remaining >= 0 && remaining <= current.lead) {
          playAlert()
          current.alerted = true
        }
        renderStep('ride-stop-' + index)
      }
      if (index > last) confirmEarly('确认现在到了 ' + name + '？已经过了下车站 ' + leg.to + '。', record)
      else record()
    }, 'ride-stop')
    control.id = 'ride-stop-' + index
    if (index === current.stationIndex) control.setAttribute('aria-current', 'location')
    const marker = element('span', '', 'ride-stop-dot')
    marker.setAttribute('aria-hidden', 'true')
    const labels = [
      index === current.stationIndex && '当前',
      index === last ? '下车' : index > last ? '下车后' : index === current.stationIndex - 1 ? '上一站' : '',
    ].filter(Boolean)
    if (index < current.stationIndex) control.setAttribute('aria-label', name + '，已过站' + (labels.length ? '，' + labels.join('，') : ''))
    if (index === last) control.classList.add('ride-destination')
    control.append(marker, element('span', name), element('small', labels.join(' · ')))
    item.append(control)
    track.append(item)
  })
  section.append(heading, track)
  panel.append(section)
  layoutRideStrip(track, track.clientWidth)
  rideStripObserver?.observe(track)
}

function riding(card, leg) {
  const lead = current.lead
  const stationIndex = current.stationIndex
  const remaining = leg.stops.length - 1 - stationIndex
  const names = leg.complete ? rideStationNames(leg) : []
  const station = names[stationIndex + 1] || (stationIndex < 0 ? leg.from : leg.stops[stationIndex])
  const passed = leg.complete && remaining < 0
  const alert = remaining > 0 && remaining <= lead && leg.complete
  const panel = setHeading(card, '乘车中', passed ? '已过下车站 ' + leg.to : '在 ' + leg.to + ' 下车',
    passed ? '你标记在 ' + station + '。可在本站下车，再规划路线。' :
      remaining === 0 ? '已确认到站，请下车。' : '听车内报站，确认实际到达的站。', leg)
  if (leg.complete) {
    if (alert) panel.append(element('p', '还有 ' + remaining + ' 站，准备下车。', 'station alert'))
    addRideStrip(panel, leg, names)
  } else {
    panel.append(element('p', '高德未返回完整站序，请以车内报站为准。', 'station'))
  }
  if (passed) {
    if (!offline) panel.append(button('从 ' + station + ' 重新规划', () => {
      const destination = current.route.end
      showPlanner(false)
      $('origin').value = station
      $('destination').value = destination
      for (const input of [$('origin'), $('destination')]) input.dispatchEvent(new Event('input'))
      $('plan-button').focus()
    }, 'primary'))
    if (station) addStationGuide(panel, station, leg)
    return
  }
  const next = button('我已下车', () => {
    if (leg.complete && current.stationIndex !== leg.stops.length - 1) {
      confirmEarly('你在 ' + leg.to + ' 下车了吗？', advance)
    } else {
      advance()
    }
  }, 'primary')
  panel.append(next)
  addRideTimer(panel, leg, remaining)
  if (station) addStationGuide(panel, station, leg)
  if (leg.complete) {
    const details = element('details')
    details.id = 'manual-reminder-settings'
    const label = element('label', '提前量')
    label.htmlFor = 'reminder-lead'
    const select = element('select')
    select.id = 'reminder-lead'
    for (const [index, name] of ['关闭提前提醒', '提前 1 站', '提前 2 站', '提前 3 站'].entries()) {
      select.append(new Option(name, String(index)))
    }
    select.value = String(lead)
    select.addEventListener('change', () => {
      current.lead = Number(select.value)
      current.alerted = remaining > 0 && remaining <= current.lead
      renderStep('reminder-lead', true)
    })
    const settings = element('fieldset')
    for (const [field, name] of [['vibration', '振动（浏览器支持时）'], ['sound', '提示音']]) {
      const option = element('label')
      const input = element('input')
      input.type = 'checkbox'
      input.checked = current[field]
      input.addEventListener('change', async () => {
        current[field] = input.checked
        if (field === 'sound' && input.checked) {
          try {
            audioContext ||= new AudioContext()
            await audioContext.resume()
          } catch {
            status('trip-status', '此浏览器无法启用提示音，仍会显示文字提醒。')
          }
        }
      })
      option.append(input, ' ' + name)
      settings.append(option)
    }
    details.append(element('summary', '手动选站提醒'), element('p', '选择实际到达的站后，按剩余站数提示。'),
      label, select, settings)
    panel.append(details)
  }
}

function confirmEarly(message, action) {
  const dialog = element('dialog')
  const controls = element('div', '', 'actions')
  controls.append(button('确认', () => {
    dialog.close()
    action()
  }, 'primary'), button('返回', () => dialog.close(), 'quiet'))
  dialog.append(element('h2', message), controls)
  dialog.addEventListener('close', () => dialog.remove(), {once: true})
  document.body.append(dialog)
  dialog.showModal()
}

function renderStep(focusId = 'step-title', reminderOpen = false) {
  rideStripObserver?.disconnect()
  const panel = $('step')
  panel.replaceChildren()
  panel.className = 'card step'
  const {route, index, steps, paused, stopped} = current
  $('trip-label').textContent = route.source + ' · ' + Math.min(index + 1, steps.length) + ' / ' + steps.length
  $('progress-fill').max = steps.length
  $('progress-fill').value = Math.min(index + 1, steps.length)
  const step = steps[index]
  panel.style.borderTopColor = step?.leg?.color || ''
  $('skip').hidden = !step || paused || stopped
  $('pause').hidden = !step || stopped
  $('pause').textContent = paused ? '继续导航' : '暂停导航'
  $('restart').hidden = !offline
  $('change').hidden = offline
  $('export').hidden = offline
  const miniAvailable = Boolean(android && !paused && !stopped && step && android.supportsMiniWindow())
  $('mini-window').hidden = !miniAvailable
  $('quick-mini-window').hidden = !miniAvailable
  if (stopped) {
    const body = setHeading(panel, '行程已结束', '已退出导航')
    body.append(button('从头开始', () => startTrip(route), 'primary'))
  } else if (paused) {
    const body = setHeading(panel, '导航已暂停', '休息一下')
    body.append(button('继续导航', () => {
      current.paused = false
      renderStep()
    }, 'primary'))
  } else if (!step) {
    const body = setHeading(panel, '行程完成', '到达 ' + route.end)
    body.append(button(offline ? '从头开始' : '规划新路线',
      () => offline ? startTrip(route) : showPlanner(false), 'primary'))
    addStationGuide(body, route.legs.at(-1).to, route.legs.at(-1))
  } else if (step.kind === 'board') {
    boarding(panel, step)
  } else if (step.kind === 'ride') {
    riding(panel, step.leg)
  } else {
    const body = setHeading(panel, '最后一步', route.finalWalk.length ? '步行到 ' + route.end : '出站',
      route.exit ? '高德建议出口 ' + route.exit : '按现场标识选择出口。')
    body.append(button('我已到达', advance, 'primary'))
    addDetails(body, '查看出站步行指引', route.finalWalk)
    addStationGuide(body, route.legs.at(-1).to, route.legs.at(-1))
  }
  if (step && index > 0 && !paused && !stopped) {
    panel.querySelector('.step-body').append(button('上一步', retreat, 'quiet'))
  }
  if (reminderOpen && $('manual-reminder-settings')) $('manual-reminder-settings').open = true
  syncAndroidTrip()
  updateReminderAccess()
  if (focusId === 'step-title') window.scrollTo(0, 0)
  const focusTarget = $(focusId) || panel.querySelector('h1')
  focusTarget.focus({preventScroll: true})
}

async function downloadTrip() {
  const route = current.route
  const [html, style, script] = await Promise.all(['/', '/style.css', '/app.js'].map(async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error('离线行程暂时无法生成。')
    return res.text()
  }))
  const data = JSON.stringify(route).replace(/[&<>]/g, (char) =>
    '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'))
  const file = html
    .replace(/<template id="network-data">[\s\S]*?<\/template>/, '<template id="network-data"></template>')
    .replace('<template id="offline-data"></template>', () => '<template id="offline-data">' + data + '</template>')
    .replace('<link rel="stylesheet" href="/style.css">', () => '<style>' + style + '</style>')
    .replace('<script type="module" src="/app.js"></script>', () =>
      '<script defer type="module">' + script.replace(/<\/script/gi, '<\\/script') + '</script>')
  if (android) {
    const result = await new Promise((resolve) => {
      window.finishAndroidExport = (value) => {
        delete window.finishAndroidExport
        resolve(value)
      }
      android.saveOffline(file)
    })
    if (result === 'error') throw new Error('离线行程保存失败。')
    return result === 'saved'
  }
  const url = URL.createObjectURL(new Blob([file], {type: 'text/html;charset=utf-8'}))
  const link = element('a')
  link.href = url
  link.download = '深圳地铁单步导航-离线行程.html'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 2000)
  return true
}

for (const control of document.querySelectorAll('dialog .close')) {
  control.addEventListener('click', () => control.closest('dialog').close())
}
$('trip-menu').addEventListener('click', () => options.showModal())
$('pause').addEventListener('click', () => {
  options.close()
  current.paused = !current.paused
  if (current.paused) current.reminderAt = 0
  status('trip-status')
  renderStep()
})
$('skip').addEventListener('click', () => {
  options.close()
  confirmEarly('跳过这一步，继续行程？', advance)
})
$('change').addEventListener('click', () => {
  options.close()
  picked.origin = null
  $('origin').value = ''
  $('origin-field').querySelector('.suggestions').hidden = true
  showPlanner(true)
})
$('restart').addEventListener('click', () => {
  options.close()
  clearPhoto()
  startTrip(current.route)
})
$('exit').addEventListener('click', () => {
  options.close()
  confirmEarly('退出当前行程？', () => {
    if (!offline) return showPlanner(false)
    clearPhoto()
    current.stopped = true
    status('trip-status')
    renderStep()
  })
})
for (const id of ['mini-window', 'quick-mini-window']) {
  $(id).addEventListener('click', () => {
    if (options.open) options.close()
    android?.openMiniWindow()
  })
}
$('export').addEventListener('click', async () => {
  options.close()
  try {
    if (await downloadTrip()) {
      status('trip-status', android ? '已保存离线行程 HTML。' : '已生成离线 HTML。可把文件传到手机，在浏览器中打开。')
    }
  } catch (error) {
    status('trip-status', error.message, true)
  }
})
if (android) {
  $('key-help').textContent = '使用同一把高德 Web 服务 Key。验证通过后会加密保存在这台手机，重开应用会自动读取。'
  window.refreshAndroidReminder = () => {
    syncAndroidTrip()
    updateReminderAccess()
  }
  window.setMetroMiniMode = (mini) => {
    document.body.classList.toggle('mini-mode', mini)
    $('mini-ride').hidden = !mini
    updateTimerDisplay()
  }
  setInterval(updateTimerDisplay, 1000)
  window.handleAndroidBack = () => {
    const dialog = document.querySelector('dialog[open]')
    if (dialog) {
      dialog.close()
      return true
    }
    if (!$('trip').hidden) {
      options.showModal()
      return true
    }
    return false
  }
}
if (offline) {
  startTrip(JSON.parse(offlineText))
} else {
  initMap()
  restoreAndroidTrip()
  $('demo-button').addEventListener('click', () => startTrip(demo))
  $('return-trip').addEventListener('click', showTrip)
  $('key-open').addEventListener('click', () => $('key-dialog').showModal())
  $('key-form').addEventListener('submit', async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const control = form.querySelector('[type="submit"]')
    control.disabled = true
    status('key-status', '正在验证 Key…')
    try {
      const key = $('key').value.trim()
      const result = await api('key', {key})
      setReady(true)
      status('key-status')
      const pending = pendingAmapLookup
      pendingAmapLookup = undefined
      $('key-dialog').close()
      status('plan-status', '高德已连接。规划后可查看高德方案。')
      if (android && result.persisted === false) {
        status($('trip').hidden ? 'plan-status' : 'trip-status', 'Key 本次可用，但手机未能保存。', true)
      }
      pending?.()
    } catch (error) {
      status('key-status', error.message.includes('10009') ?
        'Key 类型与接口不符（10009）。请在高德控制台添加「Web 服务」Key。' : error.message, true)
    } finally {
      $('key').value = ''
      control.disabled = false
    }
  })
  $('key-dialog').addEventListener('close', () => {
    $('key').value = ''
    pendingAmapLookup = undefined
  })
  $('clear-amap-key').addEventListener('click', async () => {
    try {
      await api('key', {clear: true})
      setReady(false)
      status('key-status', '已清除本机 Key。')
    } catch (error) {
      status('key-status', error.message, true)
    }
  })
  $('plan-form').addEventListener('submit', (event) => {
    event.preventDefault()
    runPlan(queryRoutes, $('plan-button'))
  })
  for (const field of ['origin', 'destination']) {
    $(field).addEventListener('input', () => {
      picked[field] = null
      $('choices').hidden = true
      $(field + '-field').querySelector('.suggestions').hidden = true
      status('plan-status')
      lookup(field)
    })
    $(field + '-field').querySelector('.open-map').addEventListener('click', () => openMap(field))
  }
  $('import-button').addEventListener('click', () =>
    runPlan(() => importRoute($('import-text').value), $('import-button')))
  $('import-file').addEventListener('change', (event) => {
    const file = event.currentTarget.files[0]
    if (!file) return
    event.currentTarget.value = ''
    runPlan(async () => {
      if (file.size > 2_000_000) throw new Error('请选择小于 2 MB 的 JSON 文件。')
      await importRoute(await file.text())
    }, $('import-button'))
  })
  api('status').then((data) => setReady(data.configured)).catch(() => setReady(false))
}
