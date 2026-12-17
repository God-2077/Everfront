import { fields, dist, clamp, point, nodes, X, Z } from './map.js'
import { releaseMember } from './formations.js'
import { castRole } from './theater.js'

export const levelsOfPressure = [
  ['关闭', 0, 0, 0, 0, 0],
  ['间歇', 115, 65, 2, 2, 1],
  ['频繁', 49, 25, 4, 3, 2],
  ['持续', 12, 9, 12, 7, 4],
  ['强袭', 10, 5, 28, 32, 6],
  ['围攻', 7, 3, 56, 48, 9],
  ['全面进攻', 4, 2, 96, 72, 14],
]
export const types = {
  air: ['f16', 'f15', 'f35', 'f22', 'a10', 'bomber', 'e3'],
  ground: ['guard', 'flak', 'shield', 'truck'],
}
export const space = (s) => {
  const slots = { air: 360, ground: 360 }
  for (const u of s.units) if (u.enemy && !u.dead && !u.gone) slots[u.kind]--
  return slots
}
export function composition(kind, count, config) {
  const mix = config?.mix
  if (!mix)
    return Array.from({ length: count }, (_, i) =>
      kind === 'air' ? castRole(i, count) : ['guard', 'truck', 'flak', 'shield'][i % 4],
    )
  const group = []
  for (const role of types[kind]) {
    const n = mix[role] ?? 0
    if (!Number.isInteger(n) || n < 0 || n > 120) return null
    for (let i = 0; i < n; i++) group.push({ role, slot: (i + 0.5) / n })
  }
  if (group.length !== count) return null
  if (kind === 'ground') group.sort((a, b) => a.slot - b.slot)
  else group.sort((a, b) => Number(b.role === 'bomber') - Number(a.role === 'bomber'))
  return group.map((v) => v.role)
}
export function waves(w) {
  const { s } = w,
    p = s.settings.pressure,
    spec = levelsOfPressure[p]
  if (!p || !spec || s.t < s.next || s.raids.length >= spec[5]) return
  if (p <= 3) {
    const kind = ['air', 'mixed', 'ground'][Math.floor(w.rand() * 3)]
    const size = Math.min(3, p + Math.floor(w.rand() * 2))
    const scale = p === 3 ? w.rand() : 0
    if (
      !w.raid(
        kind,
        scale > 0.45 ? { size, air: scale > 0.85 ? 20 : 12, ground: scale > 0.85 ? 12 : 7 } : size,
      )
    )
      s.next = s.t + 5
    return
  }
  const cap = space(s)
  if (cap.air < Math.min(24, spec[3]) && cap.ground < 32) {
    s.next = s.t + 5
    return
  }
  const air = Math.min(120, cap.air, Math.round(spec[3] * (0.75 + w.rand() * 0.5)))
  const ground = Math.min(cap.ground, Math.round(spec[4] * (0.8 + w.rand() * 0.4)))
  if (!air && !ground) {
    s.next = s.t + 6
    return
  }
  const index = (s.front ?? 0) % 5
  s.front = index + 1
  w.raid(
    !air ? 'ground' : !ground ? 'air' : 'mixed',
    { air, ground, size: 3, objective: 'base', escort: true, intensity: p },
    index,
  )
}
// Fictional occupation meter. Losing a station suspends its operations,
// never removes the player or silently replaces destroyed actors.
export function updateControl(w) {
  const { s } = w
  for (const [i, b] of s.bases.entries()) {
    const center = fields[i]
    let visitors = 0,
      home = 0
    for (const u of s.units) {
      if (u.dead || u.mode === 'waiting' || u.mode === 'cargo' || dist(u, center) > 550) continue
      if (u.enemy) visitors += u.kind === 'ground' ? 1.5 : 0.8
      else if (
        !u.staff &&
        (u.mode === 'flight' || u.kind === 'ground' || (b.occupied && (u.mode === 'home' || u.aidHere))) &&
        u.fuel > 0
      )
        home += 1
    }
    const prev = b.occupied
    b.control = clamp(
      (b.control ?? 100) + (visitors ? clamp((home - visitors) * 0.11, -4.2, 0.8) : b.occupied ? 0 : 1.2),
      0,
      100,
    )
    if (b.control <= 0 && !prev) {
      b.occupied = true
      b.relief = 0
      b.rescueAt = s.t
      w.log(center.name + ' 已沦陷 · 等待外援', 'warn', true)
    }
    if (!b.occupied) continue
    b.level = 5
    const contested = s.raids.some(
      (r) => !r.leave && r.target === i && r.intensity >= 5 && r.approaching && r.strength > 12,
    )
    const clear = visitors < 3 && !contested
    if (b.relief >= 4 && home > visitors && clear)
      b.control = Math.min(100, b.control + (visitors ? 1.25 : 3))
    b.recovery = !clear
      ? '附近仍有来袭'
      : b.relief < 4
        ? '等待外援'
        : home <= visitors
          ? '等待驻防'
          : '恢复控制中'
    if (b.control >= 55 && b.relief >= 4 && visitors < 3 && !contested) {
      b.occupied = false
      b.control = 70
      w.log(center.name + ' 恢复运作', 'ok', true)
    } else if (s.settings.autoSupply && s.t >= (b.rescueAt || 0)) {
      b.rescueAt = s.t + 15
      w.requestEngineers(i)
      for (const kind of ['air', 'ground'])
        if (!s.orders.some((o) => o.base === i && o.kind === kind)) w.order(i, kind, 6, -1, true)
      // Temporary external support can fly in even when every stand is
      // reserved. No credit until each visitor actually reaches the base.
      const inbound = s.units.filter(
        (u) =>
          !u.dead && !u.gone && u.kind === 'air' && u.external && u.base === i && !u.aidHere && !u.aidExit,
      )
      const missing = 4 - b.relief - inbound.length
      if (missing > 0 && clear) {
        const entry = center.entry,
          gate = nodes[entry]
        for (let j = 0; j < missing; j++) {
          const plane = w.make(i, 'air', 0, 'c130')
          const offset = 100 + j * 18
          const origin = point(
            gate.x + (Math.abs(gate.z) === Z ? offset : 0),
            gate.z + (Math.abs(gate.x) === X ? offset : 0),
          )
          Object.assign(plane, origin, {
            entry,
            external: true,
            escort: ++s.seq,
            relief: true,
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
  }
}
export function highPatrol(w, i, b, air, danger) {
  if (b.level < 3 || danger || b.occupied) return
  const here = air.filter(
    (u) =>
      u.mode === 'flight' && !u.back && !u.assignment && !u.manual && !u.service && !u.refuel && !u.receiver,
  )
  const keep = Math.min(Math.ceil(here.length * 0.25), i ? 3 : 8)
  const group = here.filter((u) => u.cover === i)
  for (const u of here)
    if (group.length < keep && u.cover == null && u.role !== 'e3' && u.role !== 'kc46') {
      u.cover = i
      group.push(u)
    }
  const rotate = group.filter((u, n) => n >= keep || w.s.t - u.since > u.duration)
  for (const u of here)
    if (u.cover != null && u.cover !== i && !w.s.bases[u.cover].threat && w.s.t - u.since > u.duration)
      u.back = true
  while (rotate.length) {
    const team = rotate.splice(0, 4),
      tour = w.zone(i),
      wing = ++w.s.seq
    team.forEach((u, rank) => {
      delete u.cover
      Object.assign(u, { tour, wing, rank, zone: tour[0], leg: 0 })
      if (w.s.t - u.since > u.duration) u.back = true
    })
  }
}
export function withdrawal(w, u) {
  if (u.assignment) releaseMember(w, u)
  if (u.enemy) {
    u.leaving = true
    if (u.kind === 'ground' && u.mode !== 'waiting' && u.mode !== 'road') u.mode = 'exitCross'
  } else if (u.kind === 'air') {
    u.back = true
    u.cover = null
  } else if (!u.job && !u.order) u.mode = 'parking'
}
