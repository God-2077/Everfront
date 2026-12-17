import { test, expect } from '@playwright/test'
import { Region, fields, roads, X, Z, layout } from '../src/sim/region.js'
import { dist, route, nodes, sections, sectionAt } from '../src/sim/map.js'

function make() {
  return new Region({ autoFlight: false, autoSupply: false, pressure: 0 })
}
function run(world, seconds) {
  for (let i = 0; i < seconds * 20; i++) world.step(0.05)
  world.validate()
}
test('continental separation, four distinct flight legs and continuous bounded travel', () => {
  const w = make()
  expect(layout[0].strips.length).toBe(5)
  expect([X, Z]).toEqual([18000, 12600])
  for (const f of fields.slice(1)) {
    expect(Math.abs(f.x)).toBeGreaterThan(9800)
    expect(X - Math.abs(f.x)).toBeGreaterThan(7600)
    expect(Math.abs(f.z)).toBeGreaterThan(6500)
    expect(Z - Math.abs(f.z)).toBeGreaterThan(5500)
  }
  const a = w.s.units[0],
    wings = new Set(),
    points = new Set()
  let previous = { ...a },
    max = 0
  for (let k = 0; k < 20 * 370; k++) {
    w.step(0.05)
    if (k % 20 === 0) w.validate()
    max = Math.max(max, dist(previous, a))
    previous.x = a.x
    previous.z = a.z
    if (a.mode === 'flight') {
      wings.add(a.wing)
      points.add(a.zone)
    }
  }
  expect(max).toBeLessThan(7)
  expect(points.size).toBe(4)
  expect(wings.size).toBe(1)
  expect(a.mode).toBe('parked')
})
test('cross-base air transfer keeps the same identities and never clears a casualty', () => {
  const w = make()
  w.loss(w.s.units[1])
  const id = w.order(2, 'air', 2, 0)
  const names = w.s.units.filter((u) => u.order === id).map((u) => u.id)
  expect(names.length).toBe(2)
  run(w, 52)
  const saved = JSON.parse(JSON.stringify(w.s))
  const resumed = new Region({}, saved)
  run(resumed, 420)
  expect(resumed.assigned(2, 'air').filter((u) => names.includes(u.id))).toHaveLength(2)
  expect(resumed.s.lost).toHaveLength(1)
  expect(resumed.s.arrived.air).toBe(0)
  expect(resumed.s.orders).toHaveLength(0)
})
test('only a damaged section slows traffic and even a ruined section remains passable', () => {
  const w = make(),
    r = roads[0]
  const cost = route(0, 1, w.s.health)
  w.damage(r)
  expect(route(0, 1, w.s.health).length).toBeGreaterThan(cost.length)
  w.damage(r)
  expect(route(0, 1, w.s.health).road).toBe(r.i)
  expect(w.s.health[sectionAt(r, r.length * 0.2).i]).toBe(2)
  expect(sections.length).toBeGreaterThan(100)
  const o = w.order(1, 'ground', 2, 0)
  run(w, 47)
  expect(w.s.units.some((u) => u.job === r.id && u.mode === 'job')).toBeTruthy()
  expect(w.s.units.some((u) => u.order === o && u.mode === 'road')).toBeTruthy()
  run(w, w.orderInfo(w.s.orders[0]).seconds + 30)
  expect(w.s.orders).toHaveLength(0)
  expect(w.s.health[0]).toBe(2)
  expect(w.s.arrived.ground).toBe(0)
})
test('convoy enters at a real border and a complete transit loss never credits the base', () => {
  const w = make()
  const n = w.assigned(0, 'ground').length
  const id = w.order(0, 'ground', 3)
  const group = w.s.units.filter((u) => u.order === id)
  expect(new Set(group.map((u) => u.role)).size).toBe(3)
  expect(group.every((u) => dist(u, nodes[u.entry]) === 0 && Math.abs(u.z) === Z)).toBeTruthy()
  run(w, 10)
  expect(new Set(group.map((u) => u.z)).size).toBe(3)
  for (const u of group) w.loss(u)
  expect(w.s.orders).toHaveLength(0)
  expect(w.s.transitLoss).toBe(3)
  expect(w.s.arrived.ground).toBe(0)
  expect(w.assigned(0, 'ground')).toHaveLength(n)
  expect(group.every((u) => u.mode === 'wreck')).toBe(true)
  run(w, 25)
  expect(w.s.units.some((u) => group.includes(u))).toBe(false)
})
test('reserve leaves its bay and fills a vacancy while wreck removal is pending', () => {
  const w = make()
  const unit = w.assigned(1, 'ground')[0]
  const reserve = w.assigned(1, 'ground').find((u) => u.reserve)
  w.loss(unit)
  run(w, 1)
  expect(reserve.mode).toBe('parking')
  expect(reserve.slot).toBe(unit.slot)
  expect(unit.mode).toBe('wreck')
  run(w, 33)
  expect(dist(reserve, unit)).toBeLessThan(0.1)
  expect(w.s.lost).toHaveLength(1)
})
test('report sharing, independent readiness, stand down and departure through a boundary', () => {
  const w = make()
  w.s.bases[4].floor = 2
  w.raid('air', 3, 1)
  const group = w.s.units.filter((u) => u.enemy)
  run(w, 105)
  expect(w.s.raids[0].report).toBe(true)
  expect(w.s.bases[1].level).toBeGreaterThan(1)
  expect(w.s.bases[0].level).toBe(1)
  run(w, 800)
  expect(w.s.raids.length).toBe(0)
  expect(group.every((u) => u.dead || Math.abs(u.x) === X || Math.abs(u.z) === Z)).toBe(true)
  expect(w.s.bases[4].level).toBe(2)
  expect(w.s.bases[1].level).toBe(0)
})
