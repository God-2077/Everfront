import { fields, layout, dist, nodes, groundPace, X, Z, point } from './map.js'
import { restoreStaff } from './support.js'
import { carrierType } from './airlift.js'

// Count a unit once, including reserved cargo, at the station that will receive it.
// Nobody in transit is available to be sent out on a second assignment.
const active = (u) => !u.dead && !u.gone && !u.staff && !u.enemy && !u.escort
const roles = ['air', 'ground']
export function exportable(w, i, kind) {
  const b = w.s.bases[i]
  if (!b || b.occupied || b.threat || b.level >= 4) return []
  const all = w
    .assigned(i, kind)
    .filter((u) => !u.order && !u.external && !u.job && !u.manual && !u.assignment && u.cover == null)
  const air = kind === 'air'
  let room = all.length - Math.ceil(b.goal[kind] * (b.level >= 2 ? 0.85 : 0.65))
  let defenses = all.filter((u) => ['shield', 'flak'].includes(u.role)).length - layout[i].posts
  let pilots =
    all.filter((u) => u.fast && !u.back && u.fuel > u.tank * 0.36 && u.hp >= 60).length -
    Math.max(4, Math.floor(b.goal.air * 0.4))
  let engineers = all.filter((u) => u.role === 'engineer').length - (i ? 1 : 3)
  return w.available(i, kind).filter((u) => {
    if (room <= 0 || u.external || u.escort || u.cover != null || u.hp < 65 || u.fuel < u.tank * 0.4)
      return false
    if (air && (!u.fast || pilots-- <= 0 || !w.operable(i, layout[i].stands[u.slot].s))) return false
    if (
      !air &&
      (u.role === 'engineer' ? engineers-- <= 0 : ['shield', 'flak'].includes(u.role) && defenses-- <= 0)
    )
      return false
    room--
    return true
  })
}
function groundWay(w, base, from, urgent) {
  const s = w.s,
    road = w.travel(from, base),
    cross = dist(nodes[from], nodes[base]) / groundPace.cross
  const threatened = s.raids.some((r) => !r.leave && r.report && (r.target === base || r.target === from))
  const routeCost = road * (threatened ? 1.35 : 1)
  const options = [
    ['road', routeCost],
    ['cross', cross],
  ]
  if (!s.recall && w.operable(from) && w.canReceive(base, 'plane')) {
    const waiting = s.units.filter(
      (u) =>
        !u.dead &&
        u.lift &&
        u.lift.leg < 2 &&
        (u.lift.from === from || u.lift.base === base || u.lift.at === from),
    ).length
    for (const type of ['plane', 'heli']) {
      if (!w.canReceive(base, type)) continue
      const carrier = w.carrier(base, from, type)
      if (!carrier) continue
      const trip = dist(carrier, fields[from]) + dist(fields[from], fields[base])
      options.push([type, trip / (type === 'plane' ? 105 : 76) + (type === 'plane' ? 72 : 27) + waiting * 80])
    }
    if (
      !urgent &&
      options.length === 2 &&
      s.units.some(
        (u) => !u.dead && u.lift && u.lift.leg === 2 && carrierType(u) && dist(u, fields[u.base]) < 1200,
      )
    ) {
      const station = s.bases[base]
      station.waitAirUntil ??= s.t + 18
      if (station.waitAirUntil > s.t) return 'wait'
    }
  }
  return options.sort((a, b) => a[1] - b[1])[0][0]
}
function dispatch(w, base, kind, count, from, auto, via, batch, urgent) {
  let left = count,
    first
  let wave = 0
  while (left > 0) {
    let way = kind === 'ground' ? via : 'air'
    if (way === 'auto') {
      if (from >= 0) way = groundWay(w, base, from, urgent)
      else if (w.s.recall || !w.canReceive(base, 'plane')) way = 'road'
      else if (!w.operable(base, null, true)) way = wave === 0 ? 'plane' : 'road'
      else way = wave >= 2 ? 'road' : wave === 1 ? 'heli' : 'plane'
    }
    if (way === 'wait') {
      if (auto) break
      way = 'road'
    }
    if (kind === 'ground') delete w.s.bases[base].waitAirUntil
    const id = w.sendBatch(base, kind, left, from, auto, way, null, batch)
    if (!id) break
    first ??= id
    left -= w.s.orders.find((o) => o.id === id).total
    wave++
  }
  return { first, sent: count - left }
}
export function request(
  w,
  base,
  kind,
  n,
  source = -1,
  auto = false,
  via = 'auto',
  batch = null,
  urgent = false,
) {
  if (!fields[base] || !roles.includes(kind) || !Number.isInteger(n) || n <= 0 || source === base) return
  const s = w.s
  if (!auto && source === -1 && base !== 0) source = -2
  let left = Math.min(n, 24, w.room(base, kind, true))
  if (!left) return
  batch ??= ++s.seq
  // A satellite can only place a regional request. Explicit outside expansion
  // is a command-base action. Emergency HQ takes over when the core is offline.
  if (source === -1 && base === 0 && !auto)
    return dispatch(w, base, kind, left, -1, false, via, batch, true).first
  if (source >= 0) {
    if (['plane', 'heli'].includes(via)) return w.sendBatch(base, kind, left, source, auto, via, null, batch)
    return dispatch(w, base, kind, left, source, auto, via, batch, true).first
  }
  const donors = fields
    .map((b, i) => ({
      i,
      travel: dist(b, fields[base]),
      surplus: w.assigned(i, kind).filter((u) => !u.order && !u.external).length - s.bases[i].goal[kind],
    }))
    .filter((d) => d.i !== base)
    .sort((a, b) => b.surplus - a.surplus || Number(!b.i) - Number(!a.i) || a.travel - b.travel)
  let first
  for (const d of donors) {
    if (!left) break
    const capacity = exportable(w, d.i, kind).length
    const ready = auto && !urgent ? Math.max(0, d.surplus) : capacity
    const ask = Math.min(left, ready, capacity)
    if (!ask) continue
    const result = dispatch(w, base, kind, ask, d.i, auto, 'auto', batch, urgent)
    first ??= result.first
    left -= result.sent
  }
  if (left) {
    const present = s.units.filter((u) => active(u) && u.kind === kind).length
    const needs = s.bases.reduce(
      (v, b) =>
        v +
        b.goal[kind] +
        (b.occupied && (b.threat || (!auto && kind === 'air'))
          ? 4
          : Math.min(kind === 'air' ? 8 : 4, Math.ceil(b.threat * 0.35))),
      0,
    )
    const outside = Math.min(left, Math.max(0, needs - present))
    if (outside) {
      const result = dispatch(w, base, kind, outside, -1, auto, 'auto', batch, urgent)
      first ??= result.first
    }
  }
  return first
}
export function regionalPlan(w) {
  const s = w.s
  const command = s.bases.findIndex(
    (b, i) => !b.occupied && w.operable(i) && s.sites.some((p) => p.base === i && p.hp && p.kind === 'tower'),
  )
  if (s.command !== command) {
    s.command = command
    if (s.t > 1) w.log((fields[command]?.name || '区域后备') + ' · 接管统一调度', 'air')
  }
  if (!s.settings.autoSupply) return
  for (const [i, b] of s.bases.entries()) {
    restoreStaff(w, i, b)
    restoreGarrison(w, i, b)
  }
  const report = s.bases
    .map((b, i) => {
      const damaged = s.sites.filter((p) => p.base === i && p.hp < 60).length
      const urgent = !!(
        b.occupied ||
        !w.operable(i) ||
        b.grounded ||
        b.shortfall ||
        b.trapped ||
        damaged >= 4 ||
        (b.threat && b.level >= 4)
      )
      return {
        i,
        b,
        urgent,
        priority: 100 * Number(urgent) + 50 * Number(!!b.occupied) + damaged * 4 + b.threat,
      }
    })
    .sort((a, b) => b.priority - a.priority)
  const emergency = report.some(({ urgent, b }) => urgent && !b.sentUrgent)
  for (const { b, urgent } of report) if (!urgent) b.sentUrgent = false
  if (!emergency && s.t < (s.nextConvoy || 0)) return
  let batch,
    issued = false
  for (const { b, i, urgent } of report) {
    b.sentUrgent = urgent
    if (urgent) w.requestEngineers(i)
    for (const kind of roles) {
      if (s.recall && kind === 'air') continue
      const projected = s.units.filter((u) => active(u) && u.kind === kind && (u.dest ?? u.base) === i)
      const forecast = b.threat ? Math.ceil(b.threat * Math.min(1, w.eta(i, kind) / 150) * 0.35) : 0
      const extra = Math.min(
        kind === 'air' ? 9 : 5,
        Math.max(forecast, b.occupied && b.threat ? 4 : kind === 'air' && b.trapped ? 5 : 0),
      )
      const left = b.goal[kind] + extra - projected.length
      b.reviewAt ??= {}
      if (left < 1) {
        delete b.reviewAt[kind]
        continue
      }
      if (!urgent && left < 2 && s.t < (b.reviewAt[kind] ??= s.t + 35)) continue
      batch ??= ++s.seq
      if (request(w, i, kind, left, -2, true, 'auto', batch, urgent)) issued = true
    }
  }
  s.nextConvoy = s.t + (issued ? 24 : 6)
}

function restoreGarrison(w, i, b) {
  const s = w.s,
    center = fields[i]
  if (!b.occupied || s.t < (b.rescueAt || 0) || !b.clear) return
  b.rescueAt = s.t + 15
  // Temporary external support can fly in even when every stand is
  // reserved. No credit until each visitor actually reaches the base.
  const inbound = s.units.filter(
    (u) =>
      !u.dead &&
      !u.gone &&
      u.kind === 'air' &&
      (u.external || u.order) &&
      !u.screen &&
      !u.lift &&
      (u.dest ?? u.base) === i &&
      !u.aidHere &&
      !u.aidExit,
  )
  const missing = 4 - b.relief - inbound.length
  if (missing > 0) {
    const entry = center.entry,
      gate = nodes[entry]
    for (let j = 0; j < missing; j++) {
      const plane = w.make(i, 'air', 0, 'c130')
      const offset = 300 + j * 18
      const origin = point(
        gate.x + (Math.abs(gate.z) === Z ? offset : 0),
        gate.z + (Math.abs(gate.x) === X ? offset : 0),
      )
      Object.assign(plane, origin, {
        entry,
        external: true,
        escort: ++s.seq,
        relief: true,
        command: s.command,
        mode: 'waiting',
        at: s.t + j * 1.6,
        rank: j,
        y: 21 + 3 * j,
        h: Math.atan2(center.z - origin.z, center.x - origin.x),
        v: 18,
        gate: origin,
        task: '外部空中保障',
      })
    }
    w.log(center.name + ' · 外部空中保障 × ' + missing, 'air')
  }
}
