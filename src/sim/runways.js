import { dist, layout } from './map.js'
import {
  approach,
  bookRunway,
  crossingAprons,
  holdingPoint,
  runwayAvailable,
  slotPos,
  taxiPath,
} from './motion.js'

function priority(u, t) {
  const fuel = u.fuel / u.tank
  return t - u.holdSince + Math.max(0, 0.25 - fuel) * 240 + Math.max(0, 60 - u.hp) * 0.5
}

function depart(world, u, k) {
  const r = layout[u.base].strips[k]
  bookRunway(world, u, u.base, k, false)
  u.mode = 'roll'
  const x = r.paired ? layout[u.base].strips[0].x - layout[u.base].strips[0].w : r.x - r.w
  u.path = taxiPath(u, [
    [x, r.lane, 0, 3],
    [x, r.z, 0, 3.6],
    [x + 4, r.z, 0, 4],
    [r.x + 8, r.z, 0, 14],
  ])
}

function admit(world, u, k) {
  const b = world.s.bases[u.base],
    strips = layout[u.base].strips,
    r = strips[k],
    home = strips[slotPos(u).s]
  if (b.airliftSlot?.until > world.s.t && b.airliftSlot.lane === r.lane) return false
  const merge = world.byId.get(b.apron)?.lift?.mergeLane
  if (merge === home.lane || merge === r.lane) return false
  if (!runwayAvailable(world, u.base, k, true)) return false
  bookRunway(world, u, u.base, k, true)
  u.mode = 'approach'
  delete u.holdSince
  approach(u, r)
  world.traffic.push(u)
  return true
}

// Each strip lists which other lanes can accept overflow.
// Reserve the east connector for one crossing at a time, including transports.
function divert(world, q, queues) {
  const u = q.inbound[0]
  if (!u || u.mode !== 'home') return
  const base = u.base,
    strips = layout[base].strips
  const closed = !q.indices.length
  const neighbors = strips[q.index].divert
  if (!closed && (world.s.t - u.holdSince < 18 || !neighbors?.length)) return
  const b = world.s.bases[base]
  if (world.byId.get(b.apron)?.lift || b.airliftSlot?.until > world.s.t) return
  for (const v of world.traffic) {
    if (v.dead || v.gone || v.kind !== 'air' || v.heli || (v.liftStripBase ?? v.base) !== base) continue
    if (crossingAprons(v)) return
    if (v.mode === 'approach' && v.path.length > 3 && strips[v.strip].lane === q.lane) return
  }
  const options = closed ? strips.map((_, k) => k) : neighbors
  for (const k of options) {
    const r = strips[k]
    if (r.lane === q.lane || (!closed && queues.has(r.lane)) || !world.operable(base, k)) continue
    if (
      world.traffic.some(
        (v) =>
          v.kind === 'air' &&
          !v.dead &&
          !v.heli &&
          (v.liftStripBase ?? v.base) === base &&
          (strips[v.strip]?.lane === r.lane || (v.y < 1 && Math.abs(v.z - r.lane) < 5 && v.x > r.x + r.w - 12)),
      )
    )
      continue
    if (admit(world, u, k)) return
  }
}

// Once per decision, group by physical taxi lane. The two central runways
// share one queue. Each outpost alternates turns only when both sides wait.
export function sequenceRunways(world) {
  const { t, bases, units } = world.s
  const queues = new Map()
  for (const u of units) {
    if (u.holdSince != null && u.mode !== 'home') delete u.holdSince
    if (u.mode !== 'home' && u.mode !== 'taxi') continue
    if (u.kind !== 'air' || u.dead || u.gone || u.heli || u.enemy || u.lift || u.screen || u.service) continue
    if (bases[u.base].occupied || (u.relief && u.escort)) continue
    if (u.mode === 'home') {
      if (dist(u, holdingPoint(u)) > 58) continue
      u.holdSince ??= t
    } else if (u.path.length) continue
    const index = slotPos(u).s,
      lane = layout[u.base].strips[index].lane
    let field = queues.get(u.base)
    if (!field) {
      field = new Map()
      queues.set(u.base, field)
    }
    if (!field.has(lane)) {
      const native = layout[u.base].strips[index].paired ? [1, 0] : [index]
      const indices = native.filter((k) => world.operable(u.base, k))
      field.set(lane, { index, indices, lane, inbound: [] })
    }
    const q = field.get(lane)
    if (u.mode === 'home') q.inbound.push(u)
    else q.outbound = u
  }
  for (const [base, field] of queues) {
    for (const q of field.values()) {
      q.inbound.sort((a, b) => priority(b, t) - priority(a, t) || a.id - b.id)
      const a = q.inbound[0],
        d = q.outbound
      const urgent = a && (a.fuel < a.tank * 0.09 || a.hp < 25)
      const departureTurn = d && bases[base].lastArrival?.[q.lane] && !urgent
      // Leave a gap after a landing for the head of a mixed queue. With
      // two parallel strips, a departure on 09L can overlap a landing on 09R.
      const arrivalOptions = departureTurn ? q.indices.slice(0, -1) : q.indices
      if (a) for (const k of arrivalOptions) if (admit(world, a, k)) break
      if (d) {
        for (let i = q.indices.length - 1; i >= 0; i--) {
          const k = q.indices[i]
          if (!runwayAvailable(world, base, k, false)) continue
          depart(world, d, k)
          break
        }
      }
    }
    if (layout[base].strips.length > 1) for (const q of field.values()) divert(world, q, field)
  }
}
