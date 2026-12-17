import { X, Z, fields, layout, clamp, dist } from './map.js'

// Per-world, per-tick reservations. Navigation scratch never enters a save file.
const owners = new WeakMap()
const footprint = (p) => {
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
}
const legacyObstacles = layout.map((l) => l.sites.filter((p) => p.kind !== 'strip').map(footprint))
// Non-interactive warehouse rows and container yards use the same
// footprints as the regional scenery.
for (const d of [-1, 1]) {
  for (const x of [90, 103])
    for (const z of [-46, -7, 32]) legacyObstacles[0].push({ x: d * x, z, a: 5.55, b: 6.35 })
  for (const z of [-53, -17, 20]) legacyObstacles[0].push({ x: d * 120, z, a: 3.4, b: 7.7 })
  legacyObstacles[0].push({ x: d * 88, z: -99, a: 7, b: 4.1 })
}
for (let i = 1; i < fields.length; i++) {
  const b = fields[i]
  legacyObstacles[i].push(
    { x: b.x - 19, z: b.z + 14, a: 8.6, b: 3.3 },
    { x: b.x + 7.8, z: b.z + 14, a: 6.7, b: 3.1 },
  )
}
const obstacles = layout.map((l, i) =>
  l.obstacles ? l.obstacles.filter((p) => p.kind !== 'strip').map((p) => ({ ...p })) : legacyObstacles[i],
)
const sep = 3.45
const sepParked = 2.4
const clearance = 0.85
const key = (x, z) => Math.floor(x / 8) * 8192 + Math.floor(z / 8)
const turns = [0, 0.32, -0.32, 0.66, -0.66, 1.04, -1.04, 1.37, -1.37, 1.68, -1.68, 2.2, -2.2, Math.PI]
const boxes = (x, z) => {
  for (let i = 0; i < fields.length; i++)
    if (Math.abs(x - fields[i].x) < 195 && Math.abs(z - fields[i].z) < 200) return obstacles[i]
}
const inside = (p, x, z) => Math.abs(x - p.x) < p.a + clearance && Math.abs(z - p.z) < p.b + clearance
const soft = (v) => v.kind === 'ground' && !v.manual && !v.staff && v.mode === 'idle' && !v.waitFor && !v.service
const nearLimit = (v, relax) => (relax && soft(v) ? sepParked : sep)
function blocked(blocks, u, x, z) {
  if (!blocks) return false
  for (const p of blocks) {
    if (!inside(p, x, z) || (p.id && u.service?.bay === p.id && u.service.type === 'shop')) continue
    if (!inside(p, u.x, u.z) || Math.hypot(x - p.x, z - p.z) < Math.hypot(u.x - p.x, u.z - p.z)) return true
  }
  return false
}
const solid = (blocks, u, x, z) => {
  for (const p of blocks) {
    if (!inside(p, x, z) || (p.id && u.service?.bay === p.id && u.service.type === 'shop')) continue
    if (inside(p, u.x, u.z)) continue
    return true
  }
  return false
}
const straight = (blocks, u, ax, az, bx, bz) => {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.8))
  for (let k = 1; k <= n; k++) {
    const t = k / n
    if (solid(blocks, u, ax + (bx - ax) * t, az + (bz - az) * t)) return false
  }
  return true
}
const groundAir = (u) =>
  !u.dead &&
  !u.gone &&
  (u.y ?? 0) < 1.2 &&
  (['parked', 'queued', 'taxi', 'taxiIn', 'roll', 'liftTaxi', 'liftRoll', 'loadTaxi', 'liftPark'].includes(u.mode) ||
    (['approach', 'final', 'liftFinal'].includes(u.mode) && (u.y ?? 0) < 1.2))
export class Traffic {
  constructor() {
    this.cells = new Map()
    this.free = []
    this.near = []
  }
  begin(units) {
    this.active = true
    for (const a of this.cells.values()) {
      a.length = 0
      this.free.push(a)
    }
    this.cells.clear()
    for (const u of units)
      if (u.kind === 'ground' && !u.dead && !u.gone && u.mode !== 'waiting' && u.mode !== 'cargo') this.register(u)
      else if (u.kind === 'air' && groundAir(u)) this.register(u)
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
    for (const v of this.neighbors(u)) if (dist(u, v) < sep + 0.45) return false
    this.register(u)
    return true
  }
}
// Find a short detour around fixed walls and parked vehicles when straight
// driving stalls. Bound each search to a local window and reuse its waypoints.
function detour(u, p, c, blocks, relax) {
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
        (v.mode === 'idle' || v.waitFor || v.service?.stage === 'work' || v.manual?.arrived || (v.kind === 'air' && groundAir(v)))
      )
        parked.push(v)
  const start = { x: u.x, z: u.z, i: 0, j: 0, g: 0, d: dist(u, p), score: 0 }
  let best = start
  open.push(start)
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
        seen.add(id)
        const x = u.x + i * step,
          z = u.z + j * step
        if (
          solid(blocks, u, x, z) ||
          !straight(blocks, u, a.x, a.z, x, z) ||
          parked.some((v) => (v.x - x) ** 2 + (v.z - z) ** 2 < nearLimit(v, relax) ** 2)
        )
          continue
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
export function drive(u, p, speed, dt) {
  const c = owners.get(u)
  if (!c) return
  const blocks = boxes(u.x, u.z),
    near = c.grid.neighbors(u)
  const d = dist(u, p)
  if (d < 0.03) {
    c.path = null
    c.stuck = 0
    c.squeeze = false
    return true
  }
  if (u.mode === 'road') {
    for (const v of near)
      if (
        v.mode === 'road' &&
        v.road === u.road &&
        v.dir === u.dir &&
        ((v.s - u.s) * u.dir > 0 || (u.s === v.s && v.id < u.id)) &&
        dist(u, v) < 4.6
      ) {
        u.v = 0
        return false
      }
  }
  if (c.path?.length && dist(c.goal, p) > 3) {
    c.path = []
    c.squeeze = false
  }
  if (c.path?.length && dist(u, c.path.at(-1)) < 0.6) c.path.pop()
  if (c.cool > 0) c.cool -= dt
  if (c.stuck > 1.25) {
    if (blocks && u.mode !== 'raid' && u.mode !== 'road' && !(c.cool > 0)) {
      detour(u, p, c, blocks, false)
      c.squeeze = false
      if (!c.path.length) {
        detour(u, p, c, blocks, true)
        c.squeeze = c.path.length > 0
      }
      c.cool = 3.8 + (u.id % 5)
    }
    c.side *= -1
    c.stuck = 0
  }
  const to = c.path?.at(-1) || p
  const theta = Math.atan2(to.z - u.z, to.x - u.x),
    step = Math.min(speed * dt, d)
  if (!blocks && !near.length && d <= speed * dt) {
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
    if (blocked(blocks, u, x, z)) {
      wall = true
      continue
    }
    let hit = false
    for (const v of near) {
      const gap = (x - v.x) ** 2 + (z - v.z) ** 2
      const lim = nearLimit(v, c.squeeze)
      if (gap < lim * lim && gap <= (u.x - v.x) ** 2 + (u.z - v.z) ** 2) {
        hit = true
        break
      }
    }
    if (hit) continue
    const progress = d - Math.hypot(x - p.x, z - p.z)
    c.stuck = progress < step * 0.35 ? c.stuck + dt : Math.max(0, c.stuck - dt * 0.35)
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
      c.squeeze = false
      return true
    }
    return false
  }
  c.stuck += dt
  u.v = 0
  return false
}
