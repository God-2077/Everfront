import { assets, fields, nodes, dist, point, X, Z, clamp } from './map.js'

export const profile = (u) => assets[u.role] || assets.truck
export const sides = { north: '北', east: '东', south: '南', west: '西' }
export function border(world, kind, base, choice) {
  const home = fields[base],
    entry = home.entry
  // Road columns normally use a connected gate. An explicit edge also
  // supports a continuous off-road arrival.
  if (kind !== 'air' && !sides[choice]) {
    const roll = world.rand()
    if (roll > 0.87) return border(world, kind, base, 'north')
    const gate = roll < 0.74 ? entry : fields[Math.floor(world.rand() * fields.length)].entry
    return {
      entry: gate,
      origin: nodes[gate],
      side: Math.abs(nodes[gate].z) === Z ? (nodes[gate].z < 0 ? 'north' : 'south') : nodes[gate].x < 0 ? 'west' : 'east',
    }
  }
  const near = [home.x < 0 ? 'west' : 'east', home.z < 0 ? 'north' : 'south']
  const choices = base ? [...Object.keys(sides), ...near, ...near, ...near] : Object.keys(sides)
  const side = sides[choice] ? choice : choices[Math.floor(world.rand() * choices.length)]
  const s = world.rand() * 2 - 1
  const vertical = side === 'north' || side === 'south'
  const origin = vertical
    ? point(clamp(home.x + s * 9200, 400 - X, X - 400), side === 'north' ? -Z : Z)
    : point(side === 'west' ? -X : X, clamp(home.z + s * 7400, 400 - Z, Z - 400))
  const gate = fields.map((b) => b.entry).sort((a, b) => dist(nodes[a], origin) - dist(nodes[b], origin))[0]
  return { side, origin, entry: gate, offroad: kind !== 'air' }
}
export function castRole(i, size) {
  if (i === size - 1 && size >= 7) return 'e3'
  return ['f16', 'f35', 'a10', 'bomber', 'f15', 'f22', 'a10', 'f35'][i % 8]
}
export function coverage(u) {
  if (u.dead || u.gone || u.mode === 'waiting' || u.mode === 'cargo') return 0
  if (u.kind === 'radar') return u.hp === 100 ? 4300 : u.hp > 0 ? 1450 : 0
  if (u.kind === 'ground') return 145
  if (u.mode === 'flight' || u.mode === 'inbound') return u.role === 'e3' ? 6100 : 1780
  return 0
}
export function reportSource(world, group) {
  const active = group.filter((u) => u.mode !== 'waiting' && !u.gone && !u.dead)
  const visibleTo = (p, radius) =>
    active.some((a) => Math.abs(p.x - a.x) < radius && Math.abs(p.z - a.z) < radius && dist(a, p) < radius)
  for (const b of world.s.sites)
    if (b.kind === 'radar' && b.hp > 0 && visibleTo(b, coverage(b)))
      return fields[b.base].name + (b.hp === 100 ? '雷达站' : '受损雷达站')
  for (const u of world.s.units) {
    if (u.enemy || u.dead || u.gone || ['waiting', 'cargo'].includes(u.mode)) continue
    if (u.kind === 'ground') {
      if (visibleTo(u, coverage(u))) return u.name
    } else if ((u.mode === 'flight' || u.mode === 'inbound') && visibleTo(u, coverage(u)))
      return u.name + (u.role === 'e3' ? ' 预警机' : ' 巡逻队')
  }
  return null
}
export function choreograph(world, r, group, allies) {
  if (!r.origin || r.leave || !r.air) return
  const anchor = fields[r.target]
  const eye = group.find((u) => u.role === 'e3' && u.mode === 'flight')
  const column = r.escort && world.byId.get(r.column)
  const escorting = (u) => column && !column.dead && u.role !== 'bomber' && u.rank % 3 === 0 && !u.skirmished
  const front = group.find((u) => u.kind === 'air' && u.role !== 'e3' && u.mode === 'flight' && !u.leaving && !escorting(u))
  if (!front) {
    if (eye && !r.ground && r.initial > 1 && group.some((u) => u.role !== 'e3')) r.until = world.s.t
    if (eye) eye.branch = point(r.origin.x * 0.75 + anchor.x * 0.25, r.origin.z * 0.75 + anchor.z * 0.25)
    return
  }
  if (eye && !r.split && r.formation !== 'one' && allies.some((a) => dist(a, eye) < 4900)) {
    r.split = true
    r.groups = Math.max(2, r.groups || 1)
    r.fork = point(front.x, front.z)
    world.log('来袭编队 ' + r.id + ' 分为两队', 'warn')
  }
  const far = !r.arrived && dist(front, anchor) > 1500
  const leaders = new Map()
  const stride = r.split ? Math.max(2, r.groups || 1) : 1
  const from = r.fork || r.origin
  const leg = Math.max(1, dist(from, anchor))
  for (const u of group) {
    if (u.kind !== 'air') continue
    if (u.manual || u.leaving || (u.role !== 'e3' && escorting(u))) {
      delete u.guide
      delete u.branch
      continue
    }
    if (u.role === 'e3') {
      const length = Math.max(1, dist(front, anchor))
      const f = clamp(1 - 2350 / Math.max(length, 4300), 0.15, 0.74)
      const from = r.origin
      u.branch = point(from.x + (anchor.x - from.x) * f, from.z + (anchor.z - from.z) * f)
      delete u.guide
      continue
    }
    delete u.branch
    // The animation has one leader per group on the long travel leg. Keep
    // observers independent and dissolve the formation during encounters.
    if (
      !far ||
      u.mode !== 'flight' ||
      u.skirmished ||
      (r.goal && dist(front, r.goal) < 420)
    ) {
      delete u.guide
      continue
    }
    // Passing a waypoint changes the route of a flight, not its roster.
    const key = u.rank % stride
    if (r.split) u.group = '甲乙丙丁戊己'[key] + '队'
    const guide = leaders.get(key)
    if (!guide) {
      leaders.set(key, u)
      delete u.guide
      if (r.split && !u.joined) {
        const offset = (1 - 2 * key / (stride - 1)) * (eye ? 1150 : 750)
        const p = point(
          clamp((from.x + anchor.x) / 2 + (from.z - anchor.z) / leg * offset, -X + 350, X - 350),
          clamp((from.z + anchor.z) / 2 + (anchor.x - from.x) / leg * offset, -Z + 350, Z - 350),
        )
        const passed = (u.x - p.x) * (anchor.x - from.x) + (u.z - p.z) * (anchor.z - from.z) >= 0
        if (passed || dist(u, p) < 170) u.joined = true
        else u.branch = p
      }
      continue
    }
    u.joined = guide.joined
    if (guide.branch) u.branch = guide.branch
    if (u.guide !== guide.id || u.slotLeader !== guide.id || u.slotStride !== stride) {
      u.guide = u.slotLeader = guide.id
      u.slotStride = stride
      u.flightSlot = Math.max(0, Math.floor((u.rank - guide.rank) / stride) - 1)
    }
  }
}
