import {
  clamp,
  groundPace,
  dist,
  fields,
  layout,
  nodes,
  onRoad,
  point,
  roads,
  route,
  sectionAt,
  roadFactor,
  X,
  Z,
  zones,
} from './map.js'

import { profile } from './theater.js'

export const airPace = { cruise: 110, group: 95, exit: 66, visitor: 47 }
export const angle = (d) => Math.atan2(Math.sin(d), Math.cos(d))
export const heading = (a, b) => Math.atan2(b.z - a.z, b.x - a.x)
export const turn = (u, target, rate, dt) => {
  const da = clamp(angle(target - u.h), -dt * rate, dt * rate)
  u.h = angle(u.h + da)
  return da
}
export const airStates = new Set([
  'climb',
  'flight',
  'home',
  'final',
  'approach',
  'inbound',
  'fall',
  'depart',
  'liftCruise',
  'liftFinal',
])
export const airborne = (u) =>
  u.kind === 'air' && (airStates.has(u.mode) || (u.mode === 'liftRoll' && u.y > 0))
import { outOfService } from './stores.js'
import { drive } from './streets.js'
export const canLaunch = (u) =>
  !outOfService(u) && !u.manual && u.kind === 'air' && u.mode === 'parked' && !u.order && !u.lift
export const canLand = (u) =>
  u.kind === 'air' &&
  !u.order &&
  !u.lift &&
  !u.back &&
  ['climb', 'flight', 'queued', 'taxi', 'roll'].includes(u.mode)
export const slotPos = (u) => layout[u.base][u.kind === 'air' ? 'stands' : 'pads'][u.slot]
export const height = (u) => (u.heli ? 8 + (u.id % 4) * 1.2 : 14 + (u.rank % 6) * 2.1 + (u.wing % 5) * 1.7)
const sign = (v) => (v < 0 ? -1 : 1)
export function move(u, p, speed, dt) {
  if (u.kind === 'ground') {
    speed = Math.min(speed, groundPace.road)
    const result = drive(u, p, speed, dt)
    if (result != null) return result
  }
  const d = dist(u, p),
    k = Math.min(1, (speed * dt) / Math.max(0.0001, d, Math.abs((p.y ?? 0) - u.y)))
  if (d > 0.01) turn(u, heading(u, p), 2.3, dt)
  u.x += (p.x - u.x) * k
  u.z += (p.z - u.z) * k
  u.y += ((p.y ?? 0) - u.y) * k
  u.v = speed
  return k === 1
}
export function along(u, dt) {
  const p = u.path[0]
  if (!p) return true
  const speed = p[3]
  u.v += clamp(speed - u.v, -4 * dt, 3.6 * dt)
  if (move(u, point(p[0], p[1], p[2]), Math.max(0.6, u.v), dt)) u.path.shift()
  return !u.path.length
}
function rollPath(wps) {
  const out = []
  const add = (x, z, v) => {
    const last = out[out.length - 1]
    if (last && Math.hypot(last[0] - x, last[1] - z) < 0.25) {
      last[0] = x
      last[1] = z
      last[3] = Math.min(last[3], v)
      return
    }
    out.push([x, z, 0, v])
  }
  const w = []
  for (const p of wps) {
    const last = w[w.length - 1]
    if (!last || Math.hypot(p.x - last.x, p.z - last.z) > 0.3) w.push(p)
  }
  if (w.length < 2) return out
  const n = w.length
  const legs = []
  for (let i = 0; i < n - 1; i++) {
    const dx = w[i + 1].x - w[i].x,
      dz = w[i + 1].z - w[i].z,
      d = Math.hypot(dx, dz)
    legs.push({ d, ux: dx / d, uz: dz / d })
  }
  const corners = []
  for (let i = 1; i < n - 1; i++) {
    const a = legs[i - 1],
      b = legs[i]
    const cross = a.ux * b.uz - a.uz * b.ux,
      dot = clamp(a.ux * b.ux + a.uz * b.uz, -1, 1),
      delta = Math.atan2(Math.abs(cross), dot)
    if (delta < 0.06 || delta > 2.8) {
      corners.push(null)
      continue
    }
    const tanHalf = Math.tan(delta / 2),
      avail = Math.min(5, a.d * 0.48, b.d * 0.48),
      R = Math.min(3.2, avail / tanHalf),
      t = R * tanHalf,
      vc = Math.max(1.6, Math.min(w[i - 1].v, w[i].v, R * 2.2, 5.2))
    corners.push({ t, delta, vc, s: cross >= 0 ? 1 : -1, R })
  }
  for (let i = 0; i < n - 1; i++) {
    const leg = legs[i],
      from = w[i],
      to = w[i + 1]
    const c0 = i > 0 ? corners[i - 1] : null,
      c1 = i < n - 2 ? corners[i] : null
    const s0 = c0 ? c0.t : 0,
      s1 = leg.d - (c1 ? c1.t : 0)
    const vLeg = from.v,
      nextV = c1 ? c1.vc : to.v
    const em = (s, v) => add(from.x + leg.ux * s, from.z + leg.uz * s, v)
    const decel = Math.max(0, (vLeg * vLeg - nextV * nextV) / 8 + 1.2),
      mark = s1 - decel
    for (let s = s0 + 11; s < mark - 0.4; s += 11) if (s > s0 + 0.6) em(s, vLeg)
    if (mark > s0 + 0.6 && mark < s1 - 0.3) em(mark, nextV)
    em(s1, nextV)
    if (!c1) continue
    const B = to,
      { delta, R, t } = c1,
      u2 = legs[i + 1]
    const hd = Math.sin(delta / 2)
    const nx = (u2.ux - leg.ux) / 2 / hd,
      nz = (u2.uz - leg.uz) / 2 / hd
    const cx = B.x + nx * (R / Math.cos(delta / 2)),
      cz = B.z + nz * (R / Math.cos(delta / 2))
    const ang0 = Math.atan2(B.z - leg.uz * t - cz, B.x - leg.ux * t - cx)
    const N = Math.max(2, Math.ceil(delta / 0.2))
    for (let k = 1; k <= N; k++) {
      const ang = ang0 + c1.s * delta * (k / N)
      add(cx + Math.cos(ang) * R, cz + Math.sin(ang) * R, c1.vc)
    }
  }
  return out
}
function taxiBlocked(world, u) {
  const p = u.path[0]
  if (!p) return false
  const dx = p[0] - u.x,
    dz = p[1] - u.z,
    dd = Math.hypot(dx, dz)
  if (dd < 0.05) return false
  const ux = dx / dd,
    uz = dz / dd,
    ahead = 4.6 + u.v * 1.05
  for (const v of world.s.units) {
    if (v === u || v.dead || v.gone || v.carrier) continue
    const rx = v.x - u.x,
      rz = v.z - u.z
    if (Math.abs(rx) > ahead + 4 || Math.abs(rz) > ahead + 4) continue
    const along = rx * ux + rz * uz,
      lat = Math.abs(rx * uz - rz * ux)
    if (v.kind === 'ground') {
      if (Math.hypot(rx, rz) < 5.6 && along > -1.5) return true
      continue
    }
    if (v.kind !== 'air' || v.base !== u.base || v.y > 1.2) continue
    if (['taxi', 'taxiIn', 'roll', 'liftTaxi', 'liftRoll', 'loadTaxi', 'climb'].includes(v.mode) && along > 0.2 && along < ahead && lat < 3.4)
      return true
  }
  return false
}
// Bank through changes of direction. A soft turn inside the perimeter keeps
// patrols in the world. Only an explicit exit leg can aim at the boundary.
export function fly(u, goal, alt, speed, dt, edge = false, formation = false) {
  let h = heading(u, goal)
  if (!edge && (Math.abs(u.x) > X - 35 || Math.abs(u.z) > Z - 35)) {
    h = Math.atan2(
      Math.abs(u.z) > Z - 35 ? -sign(u.z) : Math.sin(h) * 0.5,
      Math.abs(u.x) > X - 35 ? -sign(u.x) : Math.cos(h) * 0.5,
    )
  }
  const dif = angle(h - u.h)
  // Compress distant transit smoothly, keeping airfield speeds unchanged.
  const cruise = formation ? 0 : clamp((dist(u, goal) - 90) / 530, 0, 1)
  const transit = u.enemy
    ? edge
      ? airPace.exit
      : airPace.visitor
    : u.contact
      ? airPace.group
      : airPace.cruise
  const { pace, turnScale, accel } = profile(u)
  speed += ((u.heli ? 76 : transit) * pace - speed) * cruise
  if (Math.abs(dif) > 1) speed = Math.min(29, speed)
  const da = turn(u, h, u.heli ? 1.25 : 0.82 * turnScale, dt)
  u.bank += ((-da / dt) * 0.86 - u.bank) * Math.min(1, dt * 3)
  u.v += clamp(speed * (1 - 0.22 * Math.min(1, Math.abs(dif))) - u.v, -24 * dt * accel, 19 * dt * accel)
  u.x = clamp(u.x + Math.cos(u.h) * dt * u.v, -X, X)
  u.z = clamp(u.z + Math.sin(u.h) * dt * u.v, -Z, Z)
  const vy = Math.min(3, Math.max(0.8, u.v * 0.12))
  u.y += clamp(alt - u.y, -dt * vy, dt * vy)
}
export function circle(at, t, r, phase = 0) {
  return point(at.x + Math.cos(t + phase) * r, at.z + Math.sin(t + phase) * r)
}
// A join to the final approach, matching both tangents, even when arriving
// from the far side of the field. Sample by arc length rather than time.
export function approach(u, s) {
  const x = s.x - s.w - 37,
    z = s.z
  const length = dist(u, { x, z })
  const lead = Math.min(36, length * 0.33)
  const ax = u.x + Math.cos(u.h) * lead,
    az = u.z + Math.sin(u.h) * lead
  u.path = []
  for (let i = 1; i <= 48; i++) {
    const t = i / 48,
      k = 1 - t
    u.path.push([
      k * k * k * u.x + 3 * t * k * k * ax + 3 * t * t * k * (x - 32) + t * t * t * x,
      k * k * k * u.z + 3 * t * k * k * az + 3 * t * t * k * z + t * t * t * z,
      k * u.y + t * 8,
      13 - t * 3,
    ])
  }
  u.path.push([s.x - s.w + 6, z, 0, 9], [s.x + s.w - 10, z, 0, 8])
}
// Both central strips share the curved approach. Stagger entry only while
// the preceding aircraft still occupies that curve, not during touchdown.
export function approachBusy(world, base, strip) {
  if (base || strip > 1) return false
  const other = world.byId.get(world.s.bases[base].taken[1 - strip])
  return other && (other.mode === 'approach' || other.mode === 'liftFinal') && other.path?.length > 3
}
function freeStrip(world, u, landing) {
  const b = world.s.bases[u.base]
  if (b.occupied) return null
  b.arrivals ??= {}
  const strips = layout[u.base].strips
  let i = slotPos(u).s
  if (!i && landing && strips.length > 1) i = 1
  const open = (k) =>
    !b.taken[k] &&
    !(b.arrivals[k] > world.s.t) &&
    !world.s.sites.some((p) => p.base === u.base && p.strip === k && p.hp <= 0)
  if (!open(i)) {
    const lane = strips[i].lane
    i = strips.findIndex((s, k) => s.lane === lane && open(k))
    if (i < 0) return null
  }
  if (landing && approachBusy(world, u.base, i)) return null
  if (landing) b.arrivals[i] = world.s.t + 6
  b.taken[i] = u.id
  u.strip = i
  return strips[i]
}
// The lane entrance can be reused once the previous actor has advanced
// past its first animation segment. Keep its strip id until it finishes.
export function openThreshold(world, u) {
  const i = u.liftStripBase ?? u.base
  const b = world.s.bases[i]
  const r = layout[i].strips[u.strip]
  if (r && b.taken[u.strip] === u.id && u.x > r.x - r.w + 32 && u.v >= 7) delete b.taken[u.strip]
}
export function release(world, u) {
  const b = world.s.bases[u.liftStripBase ?? u.base]
  delete u.liftStripBase
  if (b && b.taken[u.strip] === u.id) delete b.taken[u.strip]
  u.strip = -1
}
function park(world, u) {
  u.v = u.bank = 0
  u.mode = 'parked'
  u.back = false
  u.wing = 0
  u.contact = 0
  u.rival = 0
  delete u.cover
  u.readyAt = world.s.t + 19
  u.h = u.heli ? 0 : -Math.PI / 2
  delete u.reverse
  world.deliver(u)
}
export function moveAir(world, u, dt) {
  const { s } = world,
    pad = slotPos(u),
    { mode } = u
  if (u.relief && u.escort) {
    const dest = fields[u.base],
      b = s.bases[u.base]
    if (!b.occupied || u.fuel < u.tank * 0.28) u.aidExit = true
    if (u.aidExit) {
      u.task = '保障返程'
      fly(u, u.gate, 21 + 3 * u.rank, 17, dt, true)
      if (dist(u, u.gate) < 3) {
        Object.assign(u, u.gate)
        u.gone = true
      }
    } else if (u.aidHere) {
      fly(u, circle(dest, s.t * 0.13 + u.rank * 1.57, 125), 21 + 3 * u.rank, 17, dt)
    } else {
      fly(u, dest, 21 + 3 * u.rank, 17, dt)
      if (dist(u, dest) < 145) {
        u.aidHere = true
        u.task = '驻站保障'
        b.relief++
        world.log(dest.name + ' · ' + u.name + ' 保障抵达', 'ok')
      }
    }
    return
  }
  if (u.lift) return world.moveLift(u, dt)
  if (u.order && u.avoidUntil > s.t && u.avoid && (mode === 'inbound' || mode === 'flight') && !u.contact) {
    fly(u, u.avoid, height(u) + 9, 22, dt)
    return
  }
  if (mode === 'parked') {
    return
  }
  u.bank *= Math.exp(-dt * 2)
  if (mode === 'queued') {
    if (s.t < u.at) return
    if (u.heli) {
      u.mode = 'climb'
      u.path = [
        [u.x, u.z, 7, 3],
        [u.x + 10, u.z, 9, 7],
      ]
      return
    }
    const strips = layout[u.base].strips,
      strip = strips[pad.s],
      lane = strip.lane,
      hold = Math.max(...strips.filter((s) => s.lane === lane).map((s) => s.x - s.w)) + 10
    if (s.bases[u.base].taxi[pad.s] > s.t) return
    s.bases[u.base].taxi[pad.s] = s.t + 2.4
    u.mode = 'taxi'
    u.reverse = false
    if ((lane - u.z) * Math.sin(u.h) < -0.01) {
      u.reverse = true
      u.path = [[u.x, lane, 0, 2.4]]
      if (u.x > hold + 0.6) u.path.push(...rollPath([{ x: u.x, z: lane, v: 4.2 }, { x: hold, z: lane, v: 4.6 }]))
    } else {
      const wps = [{ x: u.x, z: u.z, v: 3.6 }, { x: u.x, z: lane, v: 4.6 }]
      if (u.x > hold + 0.6) wps.push({ x: hold, z: lane, v: 4.6 })
      u.path = rollPath(wps)
    }
  } else if (mode === 'taxi') {
    if (u.reverse) {
      const p = u.path[0],
        dx = p[0] - u.x,
        dz = p[1] - u.z,
        d = Math.hypot(dx, dz)
      u.v += clamp(2.4 - u.v, -4 * dt, 3.6 * dt)
      const step = Math.max(0.4, u.v) * dt
      if (d <= step || d < 0.05) {
        u.x = p[0]
        u.z = p[1]
        u.path.shift()
        u.reverse = false
        u.v = Math.min(u.v, 2.4)
      } else {
        u.x += (dx / d) * step
        u.z += (dz / d) * step
      }
      return
    }
    const p0 = u.path[0]
    if (p0 && u.v < 1.5) {
      const want = Math.atan2(p0[1] - u.z, p0[0] - u.x)
      if (Math.abs(angle(want - u.h)) > 0.5) {
        turn(u, want, 2.3, dt)
        u.v = 0
        return
      }
    }
    if (taxiBlocked(world, u)) {
      u.v = 0
      return
    }
    if (!along(u, dt)) return
    const strip = freeStrip(world, u, false)
    if (!strip) {
      u.v = 0
      return
    }
    const xs = strip.x - strip.w
    u.mode = 'roll'
    u.path = rollPath([
      { x: u.x, z: u.z, v: 6 },
      { x: xs, z: strip.lane, v: 5 },
      { x: xs, z: strip.z, v: 14 },
      { x: strip.x + 8, z: strip.z, v: 14 },
    ])
  } else if (mode === 'roll') {
    if (!world.operable(u.base, u.strip)) return
    openThreshold(world, u)
    if (!along(u, dt)) return
    const strip = layout[u.base].strips[u.strip]
    u.path = [[strip.x + strip.w + 17, strip.z, height(u), 16]]
    u.mode = 'climb'
    world.log(fields[u.base].name + ' · ' + u.name + ' 已起飞', 'air')
  } else if (mode === 'climb') {
    if (u.y > 4) release(world, u)
    if (!along(u, dt)) return
    release(world, u)
    u.mode = 'flight'
    u.since = s.t
    u.flown++
    if (u.order) world.depart(u)
  } else if (mode === 'inbound') {
    const b = fields[u.base]
    fly(u, b, height(u), 17, dt)
    if (dist(u, b) < 86) {
      world.deliver(u)
      const incident = s.raids.find((r) => r.report && r.target === u.base && world.capable(u, r))
      if (incident && !s.recall && s.settings.autoFlight) {
        Object.assign(u, {
          mode: 'flight',
          since: s.t,
          duration: 240,
          wing: ++s.seq,
          contact: 0,
          cover: u.base,
          back: false,
          tour: world.zone(u.base),
          leg: 0,
          zone: 0,
          rank: 0,
          rival: 0,
        })
        u.zone = u.tour[0]
        return
      }
      u.mode = 'home'
      u.back = true
    }
  } else if (mode === 'flight') {
    if (u.back || (!u.order && u.cover == null && s.t - u.since > u.duration && !u.contact)) {
      u.mode = 'home'
      u.back = true
      u.wing = 0
      u.contact = 0
      return
    }
    world.sortie(u, dt)
  } else if (mode === 'home') {
    if (u.heli) {
      if (dist(u, pad) < 13) {
        u.mode = 'final'
        u.path = [
          [pad.x, pad.z, 6, 5],
          [pad.x, pad.z, 0, 2],
        ]
      } else fly(u, pad, 9, 9, dt)
      return
    }
    const b = fields[u.base],
      lane = layout[u.base].strips[pad.s],
      hold = point(b.x - lane.w - 90 - (u.id % 5) * 16, lane.z + ((u.id % 11) - 5) * 11)
    if (dist(u, hold) < 58) {
      const strip = freeStrip(world, u, true)
      if (strip) {
        u.mode = 'approach'
        approach(u, strip)
        return
      }
    }
    fly(
      u,
      dist(u, hold) < 55 ? circle(hold, s.t * 0.26, 36, u.id) : hold,
      height(u) + (u.id % 5) * 2.5,
      14,
      dt,
    )
  } else if (mode === 'approach' || mode === 'final') {
    if (!u.heli && !world.operable(u.base, u.strip) && u.y > 0) {
      release(world, u)
      u.mode = 'home'
      return
    }
    if (!u.heli && u.y <= 0.01) openThreshold(world, u)
    if (!along(u, dt)) return
    if (u.heli) {
      park(world, u)
      return
    }
    const strip = layout[u.base].strips[u.strip],
      xExit = strip.x + strip.w - 2
    u.mode = 'taxiIn'
    u.path = rollPath([
      { x: u.x, z: u.z, v: 4.2 },
      { x: xExit, z: strip.z, v: 3.4 },
      { x: xExit, z: strip.lane, v: 4.4 },
      { x: pad.x, z: strip.lane, v: 3.6 },
      { x: pad.x, z: pad.z, v: 2.4 },
    ])
  } else if (mode === 'taxiIn') {
    if (taxiBlocked(world, u)) {
      u.v = 0
      return
    }
    if (!along(u, dt)) return
    release(world, u)
    park(world, u)
  }
}
export function setRoad(u, node, end) {
  u.node = node
  u.end = end
  u.road = -1
  u.mode = 'road'
  u.blocked = false
  u.slow = u.offroad = false
}
export function moveRoad(world, u, dt) {
  const { health } = world.s
  if (u.road < 0) {
    if (u.node === u.end) return true
    const path = route(u.node, u.end, health)
    if (path.road == null) path.road = route(u.node, u.end, []).road
    if (path.road == null) {
      u.blocked = true
      return false
    }
    const r = roads[path.road]
    u.road = r.i
    u.dir = r.a === u.node ? 1 : -1
    u.s = u.dir === 1 ? 0 : r.length
    u.blocked = false
    if (u.detour !== true && health.some((h) => h < 2) && path.road !== route(u.node, u.end, []).road) {
      u.detour = true
      world.log(u.name + ' 已改道', 'repair')
    }
  }
  const r = roads[u.road]
  const junction = u.dir === 1 ? r.b : r.a
  if (
    junction < fields.length &&
    Math.abs(u.s - (u.dir === 1 ? r.length : 0)) < 10 &&
    dist(u, nodes[junction]) < 8
  ) {
    u.node = junction
    u.road = -1
    return u.node === u.end
  }
  const seg = sectionAt(r, u.s)
  const hp = health[seg.i]
  u.blocked = false
  u.slow = hp < 2
  // Steer onto the verge of a ruined stretch, then merge back into the column.
  const verge = hp === 0 ? 6 * Math.min(1, (u.s - seg.start) / 36, (seg.end - u.s) / 36) : 0
  // Incoming vehicles own the centre at the border. Keep departures on
  // the outer lane through the edge itself, including on a damaged road.
  const outside = r.b >= fields.length && world.streets?.active
  const lane = outside && u.dir > 0 ? 4.8 * Math.min(1, u.s / 22) : 0
  const offset = lane + (outside ? u.dir : 1) * verge
  const next = clamp(
    u.s + u.dir * dt * (u.enemy ? groundPace.visitor : groundPace.road) * profile(u).pace * roadFactor(hp),
    0,
    r.length,
  )
  if (
    !world.streets?.active &&
    world.traffic.some(
      (v) =>
        v !== u &&
        v.mode === 'road' &&
        v.road === u.road &&
        v.dir === u.dir &&
        ((v.s - u.s) * u.dir > 0 || (v.s === u.s && v.id < u.id)) &&
        Math.abs(v.s - u.s) < 3.6,
    )
  )
    return false
  // On leaving a gate, aim ahead along the road. A returning escort
  // should not reverse into the incoming queue to reach the road origin.
  const pullingOut =
    world.streets?.active && u.node < fields.length && (u.dir === 1 ? next : r.length - next) < 14
  const p = onRoad(r, pullingOut ? next + u.dir * 9 : next)
  u.offroad = verge > 0
  if (offset !== 0) {
    const a = onRoad(r, next - 20),
      b = onRoad(r, next + 20)
    const h = heading(a, b)
    p.x = clamp(p.x - Math.sin(h) * offset, -X, X)
    p.z = clamp(p.z + Math.cos(h) * offset, -Z, Z)
  }
  // A change in road condition must not teleport a vehicle onto the verge.
  const beforeX = u.x,
    beforeZ = u.z
  const reached = move(u, p, u.enemy ? groundPace.visitor : groundPace.road, dt)
  u.v = Math.hypot(u.x - beforeX, u.z - beforeZ) / dt
  if (reached || dist(u, p) < 3 || (u.v > 0.1 && dist(u, p) < (pullingOut ? 19 : 6))) u.s = next
  // Hand off at the gate perimeter. Occupied junctions should not require
  // every vehicle to touch the very same point before it can enter the yard.
  if (!reached && (next === 0 || next === r.length)) {
    const junction = next === 0 ? r.a : r.b
    if (junction >= fields.length) {
      // Clearing any point in the exit lane is sufficient.
      if (Math.abs(u.x) !== X && Math.abs(u.z) !== Z) return false
    } else if (dist(u, nodes[junction]) > 4.7) return false
  }
  if (next === 0 || next === r.length) {
    u.node = u.dir === 1 ? r.b : r.a
    u.road = -1
  }
  return u.node === u.end && u.road === -1
}
export function reverseRoad(u, end) {
  u.end = end
  if (u.road >= 0) u.dir *= -1
}
export function moveGround(world, u, dt) {
  if (u.carrier) return world.moveCargo(u, dt)
  if (u.mode === 'idle') {
    if (u.role === 'truck' && world.s.bases[u.base].level >= 1 && world.s.t >= (u.rest || 0)) {
      const p = slotPos(u),
        g = nodes[u.base]
      u.path = [
        [g.x + 6, g.z - 6 - (u.slot % 3), 0, 3],
        [p.x, p.z, 0, 3],
      ]
      u.mode = 'round'
      u.rest = world.s.t + 50 + u.slot
    }
    return
  }
  if (u.mode === 'round') {
    if (along(u, dt)) u.mode = 'idle'
    return
  }
  if (u.mode === 'gate') {
    if (dist(u, nodes[u.base]) > 3 && !move(u, nodes[u.base], 6, dt)) return
    const from = u.base
    world.depart(u)
    if (
      u.cross ||
      route(from, u.base, world.s.health).length / groundPace.road > dist(u, nodes[u.base]) / groundPace.cross
    ) {
      u.mode = 'cross'
      delete u.cross
    } else setRoad(u, from, u.base)
  } else if (u.mode === 'cross') {
    if (dist(u, nodes[u.base]) > 4 && !move(u, nodes[u.base], groundPace.cross, dt)) return
    u.mode = 'parking'
    world.deliver(u)
  } else if (u.mode === 'road') {
    if (!moveRoad(world, u, dt)) return
    if (u.escort) {
      if (u.node === u.entry) u.gone = true
      else {
        if (u.relief) world.s.bases[u.base].relief++
        setRoad(u, u.node, u.entry)
      }
    } else {
      u.mode = 'parking'
      world.deliver(u)
    }
  } else if (u.mode === 'parking') {
    if (move(u, slotPos(u), 5, dt)) {
      u.mode = 'idle'
      u.v = 0
    }
  } else if (u.mode === 'job' || u.mode === 'return') {
    if (!along(u, dt)) return
    if (u.mode === 'return') {
      u.mode = 'idle'
      u.v = 0
      return
    }
    u.mode = 'repair'
  } else if (u.mode === 'repair') world.repair(u, dt)
}
