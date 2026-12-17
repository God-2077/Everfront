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
const obstacles = layout.map((l, i) => {
  const set = l.obstacles ? l.obstacles.filter((p) => p.kind !== 'strip').map((p) => ({ ...p })) : legacyObstacles[i]
  const heli = l.stands.filter((s) => s.heli)
  if (heli.length) {
    const x0 = Math.min(...heli.map((s) => s.x)) - 4,
      x1 = Math.max(...heli.map((s) => s.x)) + 4,
      z0 = Math.min(...heli.map((s) => s.z)) - 4.5,
      z1 = Math.max(...heli.map((s) => s.z)) + 4.5
    set.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, a: (x1 - x0) / 2, b: (z1 - z0) / 2, heli: true })
  }
  return set
})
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
const solidAt = (u, x, z) => {
  for (let i = 0; i < fields.length; i++) {
    if (Math.abs(x - fields[i].x) >= 195 || Math.abs(z - fields[i].z) >= 200) continue
    if (solid(obstacles[i], u, x, z)) return true
  }
  return false
}
const clearLine = (u, ax, az, bx, bz, spacing) => {
  const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / spacing))
  for (let k = 1; k <= n; k++) {
    const t = k / n
    if (solidAt(u, ax + (bx - ax) * t, az + (bz - az) * t)) return false
  }
  return true
}
const less = (x, y) => (Math.abs(x.f - y.f) > 1e-6 ? x.f < y.f : x.h < y.h)
const pushOpen = (a, n) => {
  a.push(n)
  let k = a.length - 1
  while (k > 0) {
    const p = (k - 1) >> 1
    if (!less(n, a[p])) break
    a[k] = a[p]
    k = p
  }
  a[k] = n
}
const popOpen = (a) => {
  const top = a[0]
  const last = a.pop()
  if (a.length) {
    let k = 0
    for (;;) {
      let c = k * 2 + 1
      if (c >= a.length) break
      if (c + 1 < a.length && less(a[c + 1], a[c])) c++
      if (!less(a[c], last)) break
      a[k] = a[c]
      k = c
    }
    a[k] = last
  }
  return top
}
const di = [1, -1, 0, 0, 1, 1, -1, -1]
const dj = [0, 0, 1, -1, 1, -1, 1, -1]
const SQ2 = Math.SQRT2
function planGround(u, p) {
  const d0 = dist(u, p)
  const step = d0 <= 160 ? 4 : d0 <= 400 ? 6 : d0 <= 900 ? 10 : 16
  const margin = d0 <= 400 ? 110 : d0 <= 900 ? 140 : 180
  const maxNodes = d0 <= 400 ? 7000 : d0 <= 900 ? 14000 : 32000
  let ax = p.x,
    az = p.z,
    short = 0
  if (solidAt(u, ax, az)) {
    let best = null,
      bd = Infinity
    for (let r = 1; r <= 10 && !best; r++)
      for (let i = -r; i <= r; i++)
        for (let j = -r; j <= r; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue
          const x = p.x + i * step,
            z = p.z + j * step
          if (Math.abs(x) > X || Math.abs(z) > Z || solidAt(u, x, z)) continue
          const dd = Math.hypot(x - p.x, z - p.z)
          if (dd < bd) {
            bd = dd
            best = { x, z }
          }
        }
    if (!best) return null
    ax = best.x
    az = best.z
    short = bd
  }
  const si0 = Math.round((u.x - ax) / step),
    sj0 = Math.round((u.z - az) / step)
  let start = null
  for (let r = 0; r <= 2 && !start; r++) {
    let bd = Infinity
    for (let i = -r; i <= r; i++)
      for (let j = -r; j <= r; j++) {
        if (Math.max(Math.abs(i), Math.abs(j)) !== r) continue
        const ci = si0 + i,
          cj = sj0 + j,
          x = ax + ci * step,
          z = az + cj * step
        if (Math.abs(x) > X || Math.abs(z) > Z || solidAt(u, x, z)) continue
        const dd = Math.hypot(x - u.x, z - u.z)
        if (dd >= bd) continue
        if (!clearLine(u, u.x, u.z, x, z, Math.min(1, step / 3))) continue
        bd = dd
        start = { i: ci, j: cj, x, z }
      }
  }
  if (!start) return null
  const mc = Math.ceil(margin / step)
  const iMin = Math.min(start.i, 0) - mc,
    iMax = Math.max(start.i, 0) + mc,
    jMin = Math.min(start.j, 0) - mc,
    jMax = Math.max(start.j, 0) + mc
  const heur = (i, j) => {
    const dx = Math.abs(i),
      dy = Math.abs(j)
    return step * (dx + dy + (SQ2 - 2) * Math.min(dx, dy))
  }
  const open = [],
    seen = new Map()
  const root = { i: start.i, j: start.j, x: start.x, z: start.z, g: 0, h: heur(start.i, start.j), f: 0, parent: null }
  root.f = root.h
  seen.set((root.i + 4096) * 8192 + (root.j + 4096), 0)
  pushOpen(open, root)
  const edgeSpacing = Math.min(1.2, step / 3)
  let goal = null,
    best = null,
    bd = Infinity,
    count = 0
  while (open.length && count < maxNodes) {
    const a = popOpen(open)
    count++
    const akey = (a.i + 4096) * 8192 + (a.j + 4096)
    if (a.g > (seen.get(akey) ?? Infinity)) continue
    const dd = Math.hypot(a.x - p.x, a.z - p.z)
    if (dd < bd) {
      bd = dd
      best = a
    }
    if (a.i === 0 && a.j === 0) {
      goal = a
      break
    }
    for (let k = 0; k < 8; k++) {
      const ni = a.i + di[k],
        nj = a.j + dj[k]
      if (ni < iMin || ni > iMax || nj < jMin || nj > jMax) continue
      const x = ax + ni * step,
        z = az + nj * step
      if (Math.abs(x) > X || Math.abs(z) > Z || solidAt(u, x, z)) continue
      if (!clearLine(u, a.x, a.z, x, z, edgeSpacing)) continue
      const nk = (ni + 4096) * 8192 + (nj + 4096)
      const ng = a.g + step * (k >= 4 ? SQ2 : 1)
      if (ng >= (seen.get(nk) ?? Infinity)) continue
      seen.set(nk, ng)
      const h = heur(ni, nj)
      pushOpen(open, { i: ni, j: nj, x, z, g: ng, h, f: ng + h, parent: a })
    }
  }
  const end = goal || (best && best !== root && bd < d0 - 0.6 ? best : null)
  if (!end) return null
  const pts = []
  let cur = end
  while (cur && cur !== root) {
    pts.push({ x: cur.x, z: cur.z })
    cur = cur.parent
  }
  if (Math.hypot(root.x - u.x, root.z - u.z) > 0.6) pts.push({ x: root.x, z: root.z })
  pts.reverse()
  const smooth = []
  let anchorX = u.x,
    anchorZ = u.z,
    from = 0
  while (from < pts.length) {
    let take = pts.length - 1
    while (take > from && !clearLine(u, anchorX, anchorZ, pts[take].x, pts[take].z, 0.8)) take--
    const q = pts[take]
    smooth.push(q)
    anchorX = q.x
    anchorZ = q.z
    from = take + 1
  }
  if (!goal) short = Math.max(short, Math.hypot(end.x - p.x, end.z - p.z))
  return { pts: smooth, short }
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
    c.planned = false
    c.planShort = 0
    c.target = null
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
  const canPlan = u.mode !== 'raid' && u.mode !== 'road'
  const changed = !c.target || Math.hypot(c.target.x - p.x, c.target.z - p.z) > 3
  if (changed) {
    if (c.target && c.path?.length) {
      c.path = []
      c.squeeze = false
    }
    c.target = { x: p.x, z: p.z }
    c.planned = false
    c.planShort = 0
    if (canPlan && d > 6 && !clearLine(u, u.x, u.z, p.x, p.z, 1.2)) {
      const plan = planGround(u, p)
      if (plan && plan.pts.length) {
        c.path = plan.pts.reverse()
        c.goal = { x: p.x, z: p.z }
        c.planned = true
        c.planShort = plan.short
      }
    }
  } else if (c.path?.length && dist(c.goal, p) > 3) {
    c.path = []
    c.squeeze = false
  }
  if (c.path?.length && dist(u, c.path.at(-1)) < 0.6) c.path.pop()
  if (c.cool > 0) c.cool -= dt
  if (c.stuck > 1.25) {
    if (u.mode !== 'raid' && u.mode !== 'road' && !(c.cool > 0)) {
      c.planned = false
      c.planShort = 0
      if (blocks) {
        detour(u, p, c, blocks, false)
        c.squeeze = false
        if (!c.path.length) {
          detour(u, p, c, blocks, true)
          c.squeeze = c.path.length > 0
        }
      }
      if (canPlan && !c.path?.length) {
        const plan = planGround(u, p)
        if (plan && plan.pts.length) {
          c.path = plan.pts.reverse()
          c.goal = { x: p.x, z: p.z }
          c.planned = true
          c.planShort = plan.short
          c.squeeze = false
        }
      }
      c.cool = 3.8 + (u.id % 5)
    }
    c.side *= -1
    c.stuck = 0
  }
  if (c.planned && !c.path?.length && c.planShort > 0.05 && d <= c.planShort + 0.8) {
    u.v = 0
    c.stuck = 0
    if ((u.mode === 'job' || u.mode === 'return') && d > 4.5) return false
    return true
  }
  const to = c.path?.at(-1) || p
  const theta = Math.atan2(to.z - u.z, to.x - u.x),
    step = Math.min(speed * dt, d)
  const toD = Math.hypot(to.x - u.x, to.z - u.z)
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
    const progress = toD - Math.hypot(to.x - x, to.z - z)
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
    if (to === p && progress >= d - 0.001) {
      c.path = null
      c.stuck = 0
      c.squeeze = false
      c.planned = false
      c.planShort = 0
      c.target = null
      return true
    }
    return false
  }
  c.stuck += dt
  u.v = 0
  return false
}
