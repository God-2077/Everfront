import { X, Z, fields, layout, clamp, dist } from './map.js'
import { inLandingZone } from './road-landing.js'

// Per-world, per-tick reservations. Navigation scratch never enters a save file.
const owners = new WeakMap()
export const obstacles = layout.map((l) =>
  l.sites
    .filter((p) => p.kind !== 'strip')
    .map((p) => {
      const [a, b] = {
        hangar: [6.4, 5.4],
        shop: [7, 5.8],
        store: [6, 5],
        fuel: [6, 5],
        tower: [3, 3],
        depot: [4, 4],
        power: [3, 3],
        radar: [4, 4],
        battery: [3, 3],
      }[p.kind] || [3.25, 3.4]
      return { ...p, a, b }
    }),
)
// Non-interactive warehouse rows and container yards use the same
// footprints as the regional scenery.
for (const d of [-1, 1]) {
  for (const x of [90, 103])
    for (const z of [-46, -7, 32]) obstacles[0].push({ x: d * x, z, a: 5.55, b: 6.35 })
  for (const z of [-53, -17, 20]) obstacles[0].push({ x: d * 120, z, a: 3.4, b: 7.7 })
  obstacles[0].push({ x: d * 88, z: -99, a: 7, b: 4.1 })
}
for (let i = 1; i < fields.length; i++) {
  const b = fields[i]
  obstacles[i].push(
    { x: b.x - 19, z: b.z + 14, a: 8.6, b: 3.3 },
    { x: b.x + 7.8, z: b.z + 14, a: 6.7, b: 3.1 },
  )
}
// Include the non-interactive legacy buildings and keep the rotor apron clear.
for (const [x, z, a, b] of [
  [-24, -35, 5.6, 6.4],
  [4, -34, 4.5, 3.3],
  [30, -32.5, 4, 3.6],
  [52, 32, 6.8, 5.2],
  [40, 42, 6.8, 5.2],
  [38, 36, 5.4, 3.4],
  [27, -21.6, 3.8, 3.7],
  [32.5, -21.6, 3.8, 3.7],
  [-70.6, -5.8, 3.4, 3.4],
  [41.2, -9.2, 3.3, 3.4],
  [2.8, 30.4, 3.3, 3.3],
  [-41, -41, 9.4, 6.2],
  [-4, 32, 4.5, 3.9],
])
  obstacles[0].push({ x, z, a, b })
for (const [i, l] of layout.entries()) {
  for (const p of l.stands) if (p.heli) obstacles[i].push({ x: p.x, z: p.z, a: 4, b: 4, pad: true })
  for (const shop of l.sites.filter((p) => p.kind === 'shop'))
    obstacles[i].push({ x: shop.x + 6.4, z: shop.z, a: 3.7, b: 4.5 })
}
const sep = 3.45
const key = (x, z) => Math.floor(x / 8) * 8192 + Math.floor(z / 8)
const turns = [0, 0.32, -0.32, 0.66, -0.66, 1.04, -1.04, 1.37, -1.37, 1.68, -1.68, 2.2, -2.2, Math.PI]
const boxes = (x, z) => {
  for (let i = 0; i < fields.length; i++)
    if (Math.abs(x - fields[i].x) < 238 && Math.abs(z - fields[i].z) < 264) return obstacles[i]
}
const inside = (p, x, z) => Math.abs(x - p.x) < p.a && Math.abs(z - p.z) < p.b
function blocked(blocks, u, x, z) {
  if (!blocks) return false
  for (const p of blocks) {
    if (!inside(p, x, z) || (p.pad && !u.staff)) continue
    if (
      p.id &&
      u.service?.bay === p.id &&
      u.service.type === 'shop' &&
      ['enter', 'exit'].includes(u.service.stage) &&
      Math.abs(x - p.x) < 1 &&
      z >= p.z - 0.1
    )
      continue
    if (!inside(p, u.x, u.z) || Math.hypot(x - p.x, z - p.z) < Math.hypot(u.x - p.x, u.z - p.z)) return true
  }
  return false
}
export class Traffic {
  constructor() {
    this.cells = new Map()
    this.free = []
    this.near = []
    this.reserved = []
  }
  begin(units) {
    this.active = true
    this.reserved.length = 0
    for (const a of this.cells.values()) {
      a.length = 0
      this.free.push(a)
    }
    this.cells.clear()
    for (const u of units) {
      if (!u.dead && u.lift?.diversion && !u.lift.awaitRepair) this.reserved.push(u)
      if (
        (u.kind === 'ground' || (!u.heli && u.y < 1)) &&
        !u.dead &&
        !u.gone &&
        u.mode !== 'waiting' &&
        u.mode !== 'cargo'
      )
        this.register(u)
    }
  }
  register(u) {
    const k = key(u.x, u.z)
    let a = this.cells.get(k)
    if (!a) {
      a = this.free.pop() || []
      this.cells.set(k, a)
    }
    a.push(u)
    if (!owners.has(u)) owners.set(u, { grid: this, side: 1, stuck: 0 })
  }
  neighbors(u) {
    const a = this.near
    a.length = 0
    const k = key(u.x, u.z)
    for (let x = -8192; x <= 8192; x += 8192)
      for (let z = -1; z <= 1; z++) {
        const cell = this.cells.get(k + x + z)
        if (cell)
          for (const v of cell)
            if (
              u !== v &&
              u.carrier !== v.id &&
              !v.gone &&
              v.mode !== 'cargo' &&
              Math.abs(v.x - u.x) < 7 &&
              Math.abs(v.z - u.z) < 7
            )
              a.push(v)
      }
    return a
  }
  admit(u) {
    for (const v of this.neighbors(u)) if (dist(u, v) < vehicleGap(v) + 0.45) return false
    this.register(u)
    return true
  }
}
// Find a short detour around fixed walls and parked vehicles when straight
// driving stalls. Bound each search to a local window and reuse its waypoints.
function detour(u, p, c, blocks) {
  const span = 20,
    step = 1.8,
    open = [],
    seen = new Set(),
    parked = []
  for (const a of c.grid.cells.values())
    for (const v of a)
      if (
        v !== u &&
        Math.abs(v.x - u.x) < 40 &&
        Math.abs(v.z - u.z) < 40 &&
        (v.kind === 'air' ||
          v.mode === 'parked' ||
          v.mode === 'queued' ||
          (v.mode === 'road' && v.v < 0.2) ||
          v.mode === 'idle' ||
          v.waitFor ||
          v.service?.stage === 'work' ||
          v.manual?.arrived)
      )
        parked.push(v)
  const start = { x: u.x, z: u.z, i: 0, j: 0, g: 0, d: dist(u, p), score: 0 }
  let best = start
  open.push(start)
  seen.add(0)
  const clear = (x, z) =>
    !blocked(blocks, u, x, z) && !parked.some((v) => (v.x - x) ** 2 + (v.z - z) ** 2 < vehicleGap(v) ** 2)
  for (let n = 0; n < 600 && open.length; n++) {
    let k = 0
    for (let i = 1; i < open.length; i++) if (open[i].score < open[k].score) k = i
    const a = open[k]
    open[k] = open.at(-1)
    open.pop()
    if (a.d < best.d) best = a
    if (a.d < step || (a.g > 42 && a.d < start.d - 12)) break
    for (let i = a.i - 1; i <= a.i + 1; i++)
      for (let j = a.j - 1; j <= a.j + 1; j++) {
        const id = i * 100 + j
        if (seen.has(id) || Math.max(Math.abs(i), Math.abs(j)) > span) continue
        const x = u.x + i * step,
          z = u.z + j * step
        // Diagonal neighbours can straddle two touching building corners.
        // Reject that edge, but allow a different parent to reach the same cell.
        if (i !== a.i && j !== a.j && (!clear(a.x, z) || !clear(x, a.z))) continue
        seen.add(id)
        if (!clear(x, z)) continue
        const g = a.g + Math.hypot(x - a.x, z - a.z),
          d = Math.hypot(x - p.x, z - p.z)
        open.push({ x, z, i, j, g, d, score: g + 1.15 * d, parent: a })
      }
  }
  const path = []
  while (best.parent) {
    path.push({ x: best.x, z: best.z })
    best = best.parent
  }
  c.path = path
  c.goal = { x: p.x, z: p.z }
}
// Half of the larger of length and span at the rendered scale, with
// clearance for the tail and wing tips as the aircraft turns.
const taxiRadii = { e3: 2.85, kc46: 3.05, c130: 2.45, c17: 3.2 }
export const maxTaxiRadius = Math.max(...Object.values(taxiRadii))
export const taxiRadius = (u) => taxiRadii[u.role] ?? 1.825
// Use the same clearance from either side of a vehicle/aircraft encounter.
const vehicleGap = (v) => (v.kind === 'air' ? Math.max(sep, taxiRadius(v) + 1.15) : sep)
// On the final straight into a stand the fuselages are parallel. Use
// scaled half-spans across the row, retaining full clearance in turns.
const halfSpans = { e3: 2.55, kc46: 2.8, c130: 2.35, c17: 3 }
function aircraftGap(u, v) {
  const width = (halfSpans[u.role] ?? 1.5) + (halfSpans[v.role] ?? 1.5)
  if (
    (v.mode === 'parked' || v.mode === 'queued') &&
    Math.abs(Math.cos(u.h)) < 0.04 &&
    Math.abs(Math.cos(v.h)) < 0.04 &&
    Math.abs(u.x - v.x) >= width
  )
    return width
  return taxiRadius(u) + taxiRadius(v)
}
// Share the apron occupancy grid with aircraft. Progress along the
// assigned taxiway is suspended while a predecessor clears the junction.
export function taxiClear(u, p, step) {
  const c = owners.get(u)
  if (!c || u.y > 1 || u.heli || p.y > 1) return true
  const d = Math.max(0.00001, dist(u, p)),
    k = Math.min(1, step / d)
  const x = u.x + (p.x - u.x) * k,
    z = u.z + (p.z - u.z) * k
  const blocks = boxes(u.x, u.z)
  if (blocks)
    for (const b of blocks) {
      if (b.pad || (b.id && b.id === u.service?.bay)) continue
      if (inside(b, x, z) && !inside(b, u.x, u.z)) return false
    }
  for (const v of c.grid.neighbors(u)) {
    if (v.y > 1 || v.carrier === u.id) continue
    const limit = v.kind === 'ground' ? vehicleGap(u) : aircraftGap(u, v)
    // A departure already leaving its stand owns the merge. Stop the
    // westbound follower before its nose can box in the turning aircraft.
    if (v.mode === 'taxi' && u.x > v.x && x < u.x && x - v.x < limit + 0.5) {
      const lane = layout[v.base].strips[layout[v.base].stands[v.slot].s].lane
      if (Math.abs(u.z - lane) < 1 && v.z < lane - 0.05) return false
    }
    const gap = (x - v.x) ** 2 + (z - v.z) ** 2
    if (gap < limit * limit && gap < (u.x - v.x) ** 2 + (u.z - v.z) ** 2 - 1e-7) return false
  }
  return true
}
export function drive(u, p, speed, dt) {
  const c = owners.get(u)
  if (!c) return
  const blocks = boxes(u.x, u.z),
    near = c.grid.neighbors(u)
  const d = dist(u, p)
  // Keep through traffic clear while a transport owns this stretch.
  // Only vehicles already inside (including fresh cargo) may drive out.
  let reserved
  for (const plane of c.grid.reserved) {
    const zone = plane.lift?.diversion
    if (!zone || plane.dead || plane.lift.awaitRepair || dist(u, zone) > 105 || inLandingZone(zone, u.x, u.z))
      continue
    reserved = zone
    break
  }
  if (d < 0.03) {
    c.path = null
    c.stuck = 0
    return true
  }
  if (c.cool > 0) c.cool -= dt
  if (c.bypass > 0) c.bypass -= dt
  if (u.mode === 'road' && !(c.bypass > 0)) {
    for (const v of near)
      if (
        v.mode === 'road' &&
        v.road === u.road &&
        v.dir === u.dir &&
        ((v.s - u.s) * u.dir > 0 || (u.s === v.s && v.id < u.id)) &&
        dist(u, v) < 4.6
      ) {
        c.queue = (c.queue || 0) + dt
        if (c.queue > 2 + (u.id % 4) * 0.25) {
          c.bypass = 5
          c.queue = 0
          c.stuck = 2
          break
        }
        u.v = 0
        return false
      }
  }
  c.queue = 0
  if (c.path?.length && dist(c.goal, p) > (u.mode === 'road' ? 22 : 6)) c.path = []
  if (c.path?.length && dist(u, c.path.at(-1)) < 0.18) c.path.pop()
  if (c.stuck > 1.25) {
    if ((blocks || near.length) && !(c.cool > 0)) {
      detour(u, p, c, blocks)
      c.cool = 3.8 + (u.id % 5)
    }
    c.side *= -1
    c.stuck = 0
  }
  const to = c.path?.at(-1) || p
  const theta = Math.atan2(to.z - u.z, to.x - u.x),
    step = Math.min(speed * dt, dist(u, to))
  if (!reserved && !blocks && !near.length && !c.path?.length && d <= speed * dt) {
    u.x = p.x
    u.z = p.z
    u.h = theta
    u.v = d / dt
    return true
  }
  if (
    (u.mode === 'job' && u.path?.length > 1 && d < 4.8) ||
    (u.mode === 'return' && u.path?.length > 1 && d < 4.8)
  )
    return true
  let wall = false
  for (const diff of turns) {
    const h = theta + c.side * diff
    const x = clamp(u.x + step * Math.cos(h), -X, X),
      z = clamp(u.z + step * Math.sin(h), -Z, Z)
    if (reserved && inLandingZone(reserved, x, z)) {
      u.v = 0
      return false
    }
    if (blocked(blocks, u, x, z)) {
      wall = true
      continue
    }
    let hit = false
    for (const v of near) {
      const gap = (x - v.x) ** 2 + (z - v.z) ** 2
      if (gap < vehicleGap(v) ** 2 && gap <= (u.x - v.x) ** 2 + (u.z - v.z) ** 2) {
        hit = true
        break
      }
    }
    if (hit) continue
    const progress = d - Math.hypot(x - p.x, z - p.z)
    // A moving obstruction can invalidate a detour. Measure progress to
    // the next waypoint even while the vehicle is steering around it.
    const gain = to === p ? progress : dist(u, to) - Math.hypot(x - to.x, z - to.z)
    c.stuck = gain < step * 0.35 ? c.stuck + dt : Math.max(0, c.stuck - dt * 0.35)
    if (diff && Math.abs(diff) > 1 && wall && !c.path?.length) c.stuck += dt
    u.h += clamp(Math.atan2(Math.sin(h - u.h), Math.cos(h - u.h)), -dt * 4, dt * 4)
    u.x = x
    u.z = z
    u.v = step / dt
    if (
      d < 4.5 &&
      (u.mode === 'job' ||
        (u.mode === 'return' && u.path?.length > 1) ||
        (u.mode === 'round' && u.path?.length > 1)) &&
      Math.abs(diff) > 1
    )
      return true
    if (progress >= d - 0.001) {
      c.path = null
      c.stuck = 0
      return true
    }
    return false
  }
  c.stuck += dt
  u.v = 0
  return false
}
