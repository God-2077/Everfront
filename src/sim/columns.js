import { fields, point, clamp, dist, groundPace, X, Z } from './map.js'
import { move, heading, angle } from './motion.js'

// Keep road rank immutable. Only compact the surviving cross-country
// slots on roster changes. A delayed truck cannot stop the virtual centre.
export const columnPace = groundPace.cross * 0.86
export function arrangeCars(r, group) {
  const cars = group.filter((v) => v.kind === 'ground' && !v.leaving && !v.manual)
  if (!cars.length) return
  if (!r.columnShape) {
    const support = cars.filter((v) => ['truck', 'shield'].includes(v.role)).length
    r.columnShape =
      cars.length < 5
        ? '梯队'
        : cars.length > 18 || support * 2 >= cars.length || r.mission === 'column'
          ? '并列纵队'
          : '楔形'
  }
  cars.sort((a, b) => a.rank - b.rank)
  for (const [slot, v] of cars.entries()) v.carSlot = slot
  r.fileCount = cars.length
}
export function driveColumn(w, r, u, goal, dt) {
  const d = dist(u, goal)
  const slot = u.carSlot ?? u.rank
  const count = r.fileCount || 1
  const near = dist(u, fields[u.base]) < 190
  if (!u.deployed && (near || d < 95)) u.deployed = true
  if (u.deployed) {
    const h = slot * 2.4,
      radius = 13 + Math.sqrt(slot) * 5
    const dest = point(goal.x + Math.cos(h) * radius, goal.z + Math.sin(h) * radius)
    u.task = '分散机动'
    move(u, dest, Math.min(groundPace.cross, Math.max(1, dist(u, dest))), dt)
    return
  }
  const entry = (r.offroad && r.origin) || u
  const a = (r.centre ??= { x: entry.x, z: entry.z, h: heading(entry, goal) })
  if (a.t !== w.s.t) {
    a.t = w.s.t
    a.h += clamp(angle(heading(a, goal) - a.h), -dt * 0.12, dt * 0.12)
    const pace = Math.min(dist(a, goal), dt * columnPace)
    a.x += Math.cos(a.h) * pace
    a.z += Math.sin(a.h) * pace
  }
  const shape = r.columnShape
  const width = Math.min(10, Math.max(2, Math.ceil(Math.sqrt(count))))
  const row = Math.floor(slot / width),
    col = slot % width
  const side =
    shape === '楔形'
      ? Math.ceil(slot / 2) * (slot % 2 ? 1 : -1)
      : shape === '梯队'
        ? slot - (count - 1) / 2
        : col - (width - 1) / 2
  const behind = shape === '楔形' ? Math.abs(side) : shape === '梯队' ? slot : row
  const h = a.h
  const x = clamp(a.x - Math.cos(h) * behind * 10 - Math.sin(h) * side * 9, 2 - X, X - 2)
  const z = clamp(a.z - Math.sin(h) * behind * 10 + Math.cos(h) * side * 9, 2 - Z, Z - 2)
  const target = point(x, z)
  u.task = '越野 · ' + shape
  move(u, target, Math.min(groundPace.cross, dist(u, target) * 1.8), dt)
}
