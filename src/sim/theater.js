import { fields, nodes, dist, point, X, Z, clamp } from './map.js'

// Fictional cast and animation profiles. Values use map and animation units.
const profiles = {
  f16: ['战斗机', 1, 1, 1, 148, '连发 / 弧线'],
  f15: ['重型战斗机', 1.02, 0.93, 0.94, 178, '连发 / 弧线'],
  f22: ['高速战斗机', 1.08, 1.14, 1.12, 184, '连发 / 弹出'],
  f35: ['多用途机', 1, 1.05, 1.08, 166, '连发 / 弹出'],
  mq9: ['无人机', 0.76, 0.8, 0.7, 112, '弧线'],
  a10: ['攻击机', 0.86, 0.92, 0.85, 122, '连续曳光'],
  bomber: ['轰炸机', 0.82, 0.66, 0.65, 162, '弹出'],
  e3: ['预警机', 0.81, 0.7, 0.72, 0, '空中预警'],
  c17: ['重型运输机', 0.86, 0.78, 0.72, 0, '车辆运输'],
  kc46: ['加油机', 0.93, 0.77, 0.73, 0, '支援'],
  c130: ['运输机', 0.9, 0.78, 0.75, 0, '车辆运输'],
  ah64: ['攻击直升机', 1, 1.05, 0.9, 115, '连发 / 弧线'],
  uh1: ['通用直升机', 0.92, 1, 0.9, 0, '支援'],
  uh60: ['运输直升机', 1, 1, 1, 0, '垂直运输'],
  shield: ['防空车', 0.96, 1, 1, 195, '升空弧线'],
  flak: ['自行高射炮车', 0.92, 1, 1, 106, '持续曳光'],
  guard: ['守备坦克', 0.9, 1, 1, 94, '重型曳光'],
  truck: ['运输车', 1, 1, 1, 0, '物资运输'],
  engineer: ['工程作业车', 1, 1, 1, 0, '工程抢修'],
  fueler: ['加油车', 0.9, 1, 1, 0, '燃油保障'],
  ammo: ['弹药车', 0.92, 1, 1, 0, '载荷补给'],
  maint: ['机务车', 0.95, 1, 1, 0, '机务检修'],
  battery: ['防空阵地', 0, 1, 1, 220, '升空弧线'],
}
const other = ['支援机', 0.92, 0.87, 0.85, 0, '支援']
const cast = new Map(
  Object.entries({ ...profiles, other }).map(([role, [name, pace, turnScale, accel, reach, style]]) => [
    role,
    { name, pace, turnScale, accel, reach, style },
  ]),
)
export const profile = (u) => cast.get(u.role) || cast.get('other')
export const sides = { north: '北', east: '东', south: '南', west: '西' }
export function border(world, kind, base, choice) {
  const home = fields[base],
    entry = home.entry
  // Road columns normally use a connected gate. An explicit edge also
  // supports a continuous off-road arrival.
  if (kind !== 'air' && !sides[choice]) {
    const roll = world.rand()
    if (roll > 0.87) return border(world, kind, base, 'north')
    const gate = roll < 0.74 ? entry : 5 + Math.floor(world.rand() * 5)
    return {
      entry: gate,
      origin: nodes[gate],
      side: Math.abs(nodes[gate].z) === Z ? 'south' : nodes[gate].x < 0 ? 'west' : 'east',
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
  return ['f16', 'bomber', 'f35', 'bomber', 'a10', 'f15', 'f22', 'a10'][i % 8]
}
export function coverage(u, kind = 'air') {
  if (u.dead || u.gone || u.mode === 'waiting' || u.mode === 'cargo') return 0
  const ground = kind === 'ground'
  if (u.kind === 'radar') return u.hp === 100 ? (ground ? 1100 : 4300) : u.hp > 0 ? (ground ? 480 : 1450) : 0
  if (u.kind === 'ground') return ground ? 110 : 240
  if (u.mode === 'flight' || u.mode === 'inbound') return u.role === 'e3' ? (ground ? 1300 : 6100) : ground ? 520 : 1780
  return 0
}
export function reportSource(world, group) {
  const active = group.filter((u) => u.mode !== 'waiting' && !u.gone && !u.dead)
  const visibleTo = (p) =>
    active.some((a) => {
      const radius = coverage(p, a.kind === 'ground' ? 'ground' : 'air')
      return Math.abs(p.x - a.x) < radius && Math.abs(p.z - a.z) < radius && dist(a, p) < radius
    })
  for (const b of world.s.sites)
    if (b.kind === 'radar' && b.hp > 0 && visibleTo(b))
      return fields[b.base].name + (b.hp === 100 ? '雷达站' : '受损雷达站')
  for (const u of world.s.units) {
    if (u.enemy || u.dead || u.gone || ['waiting', 'cargo'].includes(u.mode)) continue
    if (u.kind === 'ground') {
      if (visibleTo(u)) return u.name
    } else if ((u.mode === 'flight' || u.mode === 'inbound') && visibleTo(u))
      return u.name + (u.role === 'e3' ? ' 预警机' : ' 巡逻队')
  }
  return null
}
export function choreograph(world, r, group, allies) {
  if (!r.origin || r.leave || !r.air) return
  const anchor = fields[r.target]
  const eye = group.find((u) => u.role === 'e3' && u.mode === 'flight')
  const front = group.find((u) => u.kind === 'air' && u.role !== 'e3' && u.mode === 'flight')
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
  const spread = r.split && far
  const leaders = new Map()
  for (const u of group) {
    if (u.kind !== 'air' || u.manual || u.leaving) continue
    delete u.guide
    if (u.role === 'e3') {
      const length = Math.max(1, dist(front, anchor))
      const f = clamp(1 - 2350 / Math.max(length, 4300), 0.15, 0.74)
      const from = r.origin
      u.branch = point(from.x + (anchor.x - from.x) * f, from.z + (anchor.z - from.z) * f)
    } else if (spread && !u.joined && !u.skirmished) {
      const count = Math.max(2, r.groups || 1),
        n = u.rank % count
      const side = 1 - (2 * n) / (count - 1)
      const from = r.fork || r.origin
      const offset = side * (eye ? 1150 : 750)
      const p = point(
        clamp((from.x + anchor.x) * 0.5 + offset, -X + 350, X - 350),
        clamp((from.z + anchor.z) * 0.5 - offset, -Z + 350, Z - 350),
      )
      if (dist(u, p) < 170 || dist(u, anchor) < dist(p, anchor)) {
        u.joined = true
        delete u.branch
      } else u.branch = p
      u.group = '甲乙丙丁戊己'[n] + '队'
    } else delete u.branch
    // The animation has one leader per group on the long travel leg. Keep
    // observers independent and dissolve the formation during encounters.
    if (
      !far ||
      u.mode !== 'flight' ||
      u.role === 'e3' ||
      u.bomberEscort ||
      u.skirmished ||
      (r.goal && dist(front, r.goal) < 420)
    )
      continue
    const key = r.split && !u.joined ? u.rank % Math.max(2, r.groups || 1) : 0
    const guide = leaders.get(key)
    if (!guide) leaders.set(key, u)
    else u.guide = guide.id
  }
  const leaderIds = new Set([...leaders.values()].map((v) => v.id))
  for (const u of group) {
    if (!u.bomberEscort || u.kind !== 'air' || u.manual || u.leaving || u.skirmished || u.mode !== 'flight' || leaderIds.has(u.id)) continue
    const key = r.split && !u.joined ? u.rank % Math.max(2, r.groups || 1) : 0
    const bomber = group.find(
      (b) =>
        b !== u &&
        b.role === 'bomber' &&
        b.kind === 'air' &&
        !b.dead &&
        !b.manual &&
        !b.leaving &&
        b.mode === 'flight' &&
        (r.split && !b.joined ? b.rank % Math.max(2, r.groups || 1) : 0) === key,
    )
    if (bomber) u.guide = bomber.id
  }
}
