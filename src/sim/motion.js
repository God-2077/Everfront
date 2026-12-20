import {
  clamp,
  groundPace,
  outerLane,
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
import { drive, maxTaxiRadius, taxiClear, taxiRadius } from './streets.js'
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
  if (u.kind === 'air' && !taxiClear(u, p, speed * dt)) {
    u.v = 0
    return false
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
// Trim each corner into a short quadratic arc, keeping the end points on
// the painted connectors. The same route is used by cargo and repair jobs.
export function taxiPath(u, raw) {
  const p = [[u.x, u.z, 0, 0]]
  for (const v of raw) if (v[2] || Math.hypot(v[0] - p.at(-1)[0], v[1] - p.at(-1)[1]) > 0.01) p.push(v)
  const list = []
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1],
      b = p[i],
      c = p[i + 1]
    if (!c || c[2] || b[2] || a[2]) {
      list.push(b)
      continue
    }
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]),
      m = Math.hypot(c[0] - b[0], c[1] - b[1])
    const r = Math.min(2.6, l * 0.45, m * 0.45)
    if (!r || Math.abs((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])) < 0.01) {
      list.push(b)
      continue
    }
    for (let j = 0; j <= 6; j++) {
      const t = j / 6
      const axis = (k) => b[k] + (((a[k] - b[k]) * r) / l) * (1 - t) ** 2 + (((c[k] - b[k]) * r) / m) * t * t
      list.push([axis(0), axis(1), 0, j ? 3 : b[3]])
    }
  }
  return list
}
export function along(u, dt) {
  const p = u.path[0]
  if (!p) return true
  let speed = p[3]
  if (u.kind === 'air' && !u.heli && !u.y && !p[2]) {
    const desired = Math.atan2(p[1] - u.z, p[0] - u.x)
    const gap = Math.abs(angle(desired - u.h))
    if (gap > 0.55) {
      turn(u, desired, 1.85, dt)
      u.v = Math.max(0, u.v - 7 * dt)
      return false
    }
    if (gap > 0.15) speed = Math.min(speed, 3)
  }
  u.v += clamp(speed - u.v, -4 * dt, 3.6 * dt)
  if (move(u, point(p[0], p[1], p[2]), Math.max(0.6, u.v), dt)) u.path.shift()
  return !u.path.length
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
  u.y += clamp(alt - u.y, -dt * 3, dt * 3)
}
export function circle(at, t, r, phase = 0) {
  return point(at.x + Math.cos(t + phase) * r, at.z + Math.sin(t + phase) * r)
}
// A join to the final approach, matching both tangents, even when arriving
// from the far side of the field. Sample by arc length rather than time.
export function approach(u, s, h = 0) {
  const dx = Math.cos(h),
    dz = Math.sin(h)
  const x = s.x - (s.w + 37) * dx,
    z = s.z - (s.w + 37) * dz
  const length = dist(u, { x, z })
  const lead = Math.min(36, length * 0.33)
  const ax = u.x + Math.cos(u.h) * lead,
    az = u.z + Math.sin(u.h) * lead
  u.path = []
  for (let i = 1; i <= 48; i++) {
    const t = i / 48,
      k = 1 - t
    u.path.push([
      k * k * k * u.x + 3 * t * k * k * ax + 3 * t * t * k * (x - 32 * dx) + t * t * t * x,
      k * k * k * u.z + 3 * t * k * k * az + 3 * t * t * k * (z - 32 * dz) + t * t * t * z,
      k * u.y + t * 8,
      13 - t * 3,
    ])
  }
  for (const [d, v] of [
    [6 - s.w, 9],
    [s.w - 19, s.w > 90 ? 12 : 10],
    [s.w - 3, 3],
  ])
    u.path.push([s.x + d * dx, s.z + d * dz, 0, v])
}
const landingRoll = (u) => u.mode === 'approach' || u.mode === 'liftFinal'
const onFinal = (u) => landingRoll(u) && u.path?.length <= 3 && u.v >= 7
const thresholdClear = (u, r) => Math.abs(u.z - r.z) < 1 && u.x > r.x - r.w + 21 && u.v >= 7

export function crossingAprons(u) {
  if (u.mode !== 'approach' && u.mode !== 'taxiIn') return false
  if (u.dead || u.gone || u.kind !== 'air' || u.heli || !(u.strip >= 0)) return false
  const strips = layout[u.base].strips,
    home = strips[slotPos(u).s]
  return (
    strips[u.strip]?.lane !== home.lane &&
    (u.mode === 'approach' || Math.abs(u.z - home.lane) > 1 || u.x > home.x + home.w)
  )
}

// The reservation protects entry. Once the leader is established on the
// straight, a trailing arrival can fly the join, but departures must wait
// until the leader is physically clear of the threshold.
export function runwayAvailable(world, base, strip, arriving) {
  const b = world.s.bases[base],
    strips = layout[base].strips,
    field = strips[strip]
  const owner = (k) => {
    const u = world.byId.get(b.taken[k])
    if (u && !u.dead && !u.gone && u.strip === k && (u.liftStripBase ?? u.base) === base) return u
  }
  const lead = owner(strip)
  if (lead && (!arriving || !onFinal(lead))) return false
  const shared = field.paired
  if (shared) {
    const other = owner(1 - strip)
    // The turn onto 09R crosses 09L. Neither direction may enter
    // that crossing while a departure is still lining up there.
    if (other && !landingRoll(other) && other.x < field.x - field.w + 9) return false
    if (other && landingRoll(other) && (arriving ? !onFinal(other) : strip === 1)) return false
  }
  if (arriving && b.arrivals?.[strip] > world.s.t) return false
  let rolling = 0
  for (const u of world.traffic) {
    if (u.dead || u.gone || u.kind !== 'air' || u.heli || (u.liftStripBase ?? u.base) !== base) continue
    if (landingRoll(u) && strips[u.strip]?.lane === field.lane) {
      if (!arriving) {
        if (u.strip === strip && u.x < field.x + 12 && !thresholdClear(u, field)) return false
      } else if (u.v < 0.2 || ++rolling >= (field.w > 90 || shared ? 3 : 2)) return false
    }
    if (!arriving) continue
    if (
      u.mode === 'approach' &&
      u.path.length > 3 &&
      crossingAprons(u) &&
      strips[slotPos(u).s].lane === field.lane
    )
      return false
    // A slow or stopped exit matters only until the tail clears the strip.
    // Taxiing all the way back to a distant stand consumes no landing slot.
    if (
      (u.mode === 'taxiIn' || u.mode === 'loadTaxi') &&
      u.y < 1 &&
      u.v < 0.2 &&
      Math.abs(u.x - field.x) <= field.w + 6 &&
      (u.z > field.lane + 2 || (u.z >= field.lane - 2 && u.x > field.x + field.w - 8)) &&
      u.z <= (shared ? strips[1].z : field.z) + 3
    )
      return false
  }
  return true
}

export function bookRunway(world, u, base, strip, arriving) {
  const b = world.s.bases[base]
  b.taken[strip] = u.id
  u.strip = strip
  if (arriving) {
    b.arrivals ??= {}
    b.arrivals[strip] = world.s.t + 6
  }
  b.lastArrival ??= {}
  b.lastArrival[layout[base].strips[strip].lane] = arriving
}
export function connector(base, from, to) {
  const { strips, apron, junction } = layout[base]
  const x = (z) => strips.find((r) => r.lane === z)?.connector ?? apron.link
  const a = x(from),
    b = to == null ? apron.link : x(to)
  return [
    [a, from, 0, 6],
    ...(a === b
      ? []
      : [
          [a, junction, 0, 6],
          [b, junction, 0, 6],
        ]),
    [b, to ?? apron.z, 0, to == null ? 5 : 6],
  ]
}
// The two central runways cross the same eastbound clearance line.
export function mustYieldExit(world, u) {
  const base = u.liftStripBase ?? u.base
  const strip = layout[base].strips[u.strip]
  if (!strip?.paired || u.y > 1) return false
  const edge = layout[base].strips[0].x + layout[base].strips[0].w
  if (u.x < edge - 12) return false
  const b = world.s.bases[base],
    owner = world.byId.get(b.exitOwner)
  // Hold the junction through the turn, including the last few metres
  // on the parallel lane. A carrier at the cargo stand no longer owns it.
  if (
    owner &&
    owner !== u &&
    !owner.dead &&
    !owner.gone &&
    owner.x >= edge - 12 &&
    owner.x < edge + 7 &&
    owner.z >= strip.lane - 0.1 &&
    owner.z <= layout[base].strips[1].z + 1 &&
    owner.y < 1 &&
    (landingRoll(owner) || (owner.x > edge - 8 && ['taxiIn', 'loadTaxi'].includes(owner.mode)))
  ) {
    u.v = 0
    return true
  }
  b.exitOwner = u.id
  return false
}
export function holdingPoint(u) {
  const r = layout[u.base].strips[slotPos(u).s]
  return point(r.x - r.w - 95 - (u.id % 5) * 9, r.z + ((u.id % 11) - 5) * 7)
}

// Choose a turnoff once, at touchdown. The central pair has a different
// pavement layout. Transfers and heavy aircraft use the full-length roll.
function chooseTurnoff(world, u, pad) {
  if (u.strip !== pad.s || layout[u.base].strips[u.strip].paired || ['c130', 'c17', 'kc46', 'e3'].includes(u.role)) return
  const r = layout[u.base].strips[u.strip]
  // These are the two intermediate links painted by buildRegion.
  for (const x of [r.x, r.x + r.w / 2]) {
    if (x < pad.x + 7 || x - u.x < 36) continue
    // Enter the westbound stream behind existing traffic. Never stop
    // halfway through the turn waiting for a gap in the departure line.
    if (
      world.s.units.some(
        (v) =>
          v !== u &&
          !v.dead &&
          !v.gone &&
          v.kind === 'air' &&
          !v.heli &&
          // A preceding aircraft can still be rolling east, short of this
          // junction, when we touch down. Its return leg runs west across it.
          (v.x > x - 8 ||
            (landingRoll(v) && v.strip === u.strip && v.x > u.x && (v.exitX ?? r.x + r.w) >= x)) &&
          v.x < r.x + r.w + 10 &&
          v.y < 1 &&
          Math.abs(v.z - r.lane) < 12 &&
          !['parked', 'queued'].includes(v.mode),
      )
    )
      continue
    u.exitX = x
    u.path = [
      [x - 17, r.z, 0, 10],
      [x - 1, r.z, 0, 3],
    ]
    return
  }
}

function turnoffX(u, r) {
  return u.exitX ?? (r.paired ? r.x + layout[u.base].strips[0].w : r.x + r.w - 2)
}

// Recheck the westbound stream at every link, including full-length exits.
// Another arrival or a returning carrier can enter from the east after touchdown.
function yieldAtTurnoff(world, u, dt) {
  const r = layout[u.base].strips[u.strip]
  if (!r || u.z <= r.lane + 0.4 || u.z > r.lane + 7) return false
  const x = turnoffX(u, r)
  if (Math.abs(u.x - x) > 1.5) return false
  // Returning transports (liftPark) also use this lane but no longer
  // occupy a runway slot, so the tower's traffic list alone is incomplete.
  const traffic = world.s.units.some((v) => {
    if (v === u || v.dead || v.gone || v.kind !== 'air' || v.heli || v.y > 1) return false
    const gap = taxiRadius(u) + taxiRadius(v)
    return (
      v.x > x - gap - 0.5 &&
      v.x < x + 22 &&
      v.z <= r.lane + 0.4 &&
      v.z > r.lane - gap &&
      (v.mode === 'taxiIn' || v.mode === 'taxi' || v.mode === 'liftRoll' || v.mode === 'liftPark')
    )
  })
  if (!traffic) return false
  u.v = 0
  // A short pushback along the paved link restores clearance without
  // reversing the aircraft's heading or bypassing the occupancy checks.
  const clearZ = r.lane + taxiRadius(u) + maxTaxiRadius + 0.5
  if (u.z < clearZ) {
    const step = Math.min(clearZ - u.z, dt * 1.5)
    if (taxiClear(u, point(u.x, clearZ), step)) u.z += step
  }
  return true
}

// Reuse the threshold only on the runway, never during a carrier's long
// taxi from the apron. An older aircraft cannot release a newer booking.
export function openThreshold(world, u) {
  const i = u.liftStripBase ?? u.base
  const b = world.s.bases[i]
  const r = layout[i].strips[u.strip]
  if (r && b.taken[u.strip] === u.id && thresholdClear(u, r)) delete b.taken[u.strip]
}
export function release(world, u) {
  const b = world.s.bases[u.liftStripBase ?? u.base]
  delete u.liftStripBase
  delete u.exitX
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
  world.deliver(u)
}
export function moveAir(world, u, dt) {
  const { s } = world,
    pad = slotPos(u),
    { mode } = u
  if (u.screen) return world.screenFlight(u, dt)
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
    const strip = layout[u.base].strips[pad.s]
    if (!world.operable(u.base, pad.s) && !(strip.paired && world.operable(u.base, 1 - pad.s))) return
    const held = s.bases[u.base].airliftSlot
    if (held?.until > s.t && held.lane === strip.lane) return
    const carrier = world.byId.get(s.bases[u.base].apron)
    if (
      carrier &&
      !carrier.dead &&
      carrier.lift &&
      !carrier.heli &&
      (carrier.lift.mergeLane === strip.lane ||
        (carrier.mode === 'liftRoll' && layout[u.base].strips[carrier.strip]?.lane === strip.lane))
    )
      return
    if (s.bases[u.base].taxi[pad.s] > s.t) return
    if (
      world.traffic.some(
        (v) => v.exitX != null && !v.dead && v.base === u.base && v.strip === pad.s && u.x > v.exitX - 8,
      )
    )
      return
    // Reserve the merge before leaving the stand. Waiting on the lane
    // itself can trap an aircraft already travelling west.
    if (
      s.units.some(
        (v) =>
          v !== u &&
          v.kind === 'air' &&
          !v.dead &&
          v.y < 1 &&
          (Math.abs(v.z - strip.lane) < 5 || (v.mode === 'taxi' && Math.abs(v.z - strip.lane) < 10)) &&
          v.x > u.x - 11 &&
          v.x < u.x + (taxiRadius(u) > 2 || taxiRadius(v) > 2 ? 32 : 19),
      )
    )
      return
    s.bases[u.base].taxi[pad.s] = s.t + 2.4
    u.mode = 'taxi'
    u.path = taxiPath(u, [
      [u.x, strip.lane, 0, 2.8],
      [Math.min(pad.x, strip.x - strip.w + 3), strip.lane, 0, 5.5],
    ])
  } else if (mode === 'taxi') {
    // The westmost central stand joins beyond the usual hold line. Do not
    // turn east into the queue to reach it, including on older taxi paths.
    const strip = layout[u.base].strips[pad.s]
    if (u.x < strip.x - strip.w + 3 && Math.abs(u.z - strip.lane) < 0.1 && u.path[0]?.[0] > u.x)
      u.path = []
    // Keep the queue spaced on the taxiway.
    if (
      world.traffic.some(
        (v) =>
          v !== u &&
          v.base === u.base &&
          v.mode === 'taxi' &&
          Math.abs(v.z - u.z) < 1.2 &&
          (v.x < u.x || (v.x === u.x && v.id < u.id)) &&
          u.x - v.x < taxiRadius(u) + taxiRadius(v) + 0.85,
      )
    ) {
      u.v = 0
      return
    }
    // The tower sequences this queue head together with returning flights.
    if (along(u, dt)) u.v = 0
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
    const hold = holdingPoint(u)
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
    if (!u.heli && mustYieldExit(world, u)) return
    const touchingDown = !u.heli && u.path.length === 3
    if (!along(u, dt)) {
      if (touchingDown && u.path.length === 2) chooseTurnoff(world, u, pad)
      return
    }
    if (u.heli) {
      park(world, u)
      return
    }
    const strip = layout[u.base].strips[u.strip]
    u.mode = 'taxiIn'
    const x = turnoffX(u, strip)
    const lane = layout[u.base].strips[pad.s].lane
    const transfer = lane === strip.lane ? [] : connector(u.base, strip.lane, lane)
    u.path = taxiPath(u, [
      [x, strip.z, 0, 3],
      [x, strip.lane, 0, 3],
      ...transfer,
      [pad.x, lane, 0, 6],
      [pad.x, pad.z, 0, 2.5],
    ])
  } else if (mode === 'taxiIn') {
    if (u.exitX != null && u.x < u.exitX - 4) delete u.exitX
    if (yieldAtTurnoff(world, u, dt)) return
    if (!along(u, dt)) {
      if (u.path.length <= 2) release(world, u)
      return
    }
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
  const lane = outside && u.dir > 0 ? outerLane * Math.min(1, u.s / 22) : 0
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
  // Once a gate is congested, keep a forward destination beyond the
  // obstruction. Advance the route cursor only by actual forward travel.
  const bypass = world.streets?.active && (u.bypassTo > world.s.t || u.offroad || dist(u, onRoad(r, u.s)) > 8)
  const p = onRoad(r, next + u.dir * (pullingOut ? 9 : bypass ? 14 : 0))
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
  if (reached || dist(u, p) < 3 || (u.v > 0.1 && dist(u, p) < (pullingOut ? 19 : bypass ? 17 : 6))) {
    u.s = next
    u.stall = 0
  } else {
    u.stall = (u.stall || 0) + dt
    if (u.stall > 1.2) u.bypassTo = world.s.t + 4
  }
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
