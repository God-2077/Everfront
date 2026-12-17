import { dist, layout } from './map.js'
import { fly, circle, heading, angle } from './motion.js'
import { surface, canTarget } from './targets.js'
import { spend } from './stores.js'

// Arcade gravity in map units. A pass has a committed straight leg and a turn-around.
// Released objects have no target reference, propulsion or steering.
const gravity = 12
export function bombRun(w, u, dt) {
  const s = w.s
  if (!u.bombs || u.leaving || u.mode !== 'flight') return false
  const id = u.manual?.target || u.dropTarget
  const target = w.byId.get(id) || s.sites.find((p) => p.id === id)
  if (!u.pass && (!target || !target.hp || !canTarget(u, target) || dist(u, target) > 420)) return false
  const alt = 16 + (u.rank % 5) * 2
  if (!u.pass) {
    const diff = angle(heading(u, target) - u.h)
    if (dist(u, target) < 34 && Math.abs(diff) > 1) u.pass = { until: s.t + 3.5, remaining: 0 }
    else if (Math.abs(diff) < 0.14 && dist(u, target) < 33 && u.v < 21) {
      u.pass = { until: s.t + 5, remaining: 4, next: s.t }
    }
  }
  u.task = u.pass?.remaining ? '连续投弹' : u.pass ? '拉开间距' : '进入轰炸航段'
  fly(u, u.pass ? circle(u, u.h, 70) : target, alt, 16, dt)
  if (u.pass && s.t >= u.pass.until) {
    delete u.pass
    delete u.dropTarget
  }
  return true
}
export function updateDrops(w, dt) {
  const s = w.s
  const list = (s.bombs ??= [])
  let n = 0
  for (const b of list) {
    const step = Math.min(dt, (b.vy + Math.sqrt(b.vy * b.vy + 2 * gravity * b.y)) / gravity)
    b.x += b.vx * step
    b.z += b.vz * step
    b.y += b.vy * step - gravity * step * step * 0.5
    b.vy -= gravity * step
    if (b.y > 0.00001) {
      list[n++] = b
      continue
    }
    b.y = 0
    w.fx('hit', b)
    for (const v of s.units) {
      if (
        v.dead ||
        v.gone ||
        v.enemy === b.enemy ||
        !surface(v) ||
        v.mode === 'waiting' ||
        v.mode === 'cargo'
      )
        continue
      const d = dist(v, b)
      if (d < 9) w.damage(v, Math.ceil(130 * (1 - d / 9)))
    }
    if (b.enemy)
      for (const v of s.sites) {
        if (!v.hp) continue
        const d =
          v.kind === 'strip'
            ? Math.hypot(Math.max(0, Math.abs(v.x - b.x) - layout[v.base].strips[v.strip].w), b.z - v.z)
            : dist(v, b)
        if (d < 11) w.damage(v, Math.ceil(145 * (1 - d / 11)))
      }
  }
  list.length = n
  for (const u of s.units) {
    const run = u.pass
    if (
      !run?.remaining ||
      u.dead ||
      u.mode !== 'flight' ||
      u.leaving ||
      w.raidIndex.get(u.wing)?.leave ||
      s.t < run.next ||
      u.dodgeUntil > s.t
    )
      continue
    if (!spend(u, 'bombs')) continue
    list.push({
      x: u.x,
      z: u.z,
      y: u.y + 0.08,
      vx: u.vx,
      vy: u.vy,
      vz: u.vz,
      source: u.id,
      enemy: u.enemy,
      at: s.t,
    })
    run.remaining--
    run.next = s.t + 0.26
  }
}
