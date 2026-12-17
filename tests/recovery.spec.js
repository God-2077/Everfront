import { test, expect } from '@playwright/test'
import { Region, fields, nodes, roads } from '../src/sim/region.js'
import { onRoad, dist } from '../src/sim/map.js'
import { setRoad } from '../src/sim/motion.js'
import { planServices } from '../src/sim/support.js'
import { beginActions, stepBeats } from '../src/sim/beats.js'
function world(auto = true) {
  return new Region({ pressure: 0, autoFlight: auto, autoSupply: auto }, null, 881)
}
function run(w, t) {
  for (let i = 0; i < 20 * t; i++) w.step(0.05)
  w.validate()
}
function restore(w) {
  return new Region({}, JSON.parse(JSON.stringify(w.s)))
}
function occupy(w) {
  const b = w.s.bases[1]
  Object.assign(b, { occupied: true, control: 0, level: 5, rescueAt: 0 })
  for (const p of w.s.sites) if (p.base === 1 && ['tower', 'radar', 'store'].includes(p.kind)) p.hp = 0
  return b
}
for (const way of ['plane', 'heli'])
  test(way + ' carries available engineers to a damaged outstation and repairs finish', () => {
    let w = world()
    occupy(w)
    for (const u of w.assigned(1, 'ground')) if (u.role === 'engineer') w.loss(u)
    if (way === 'heli')
      for (const u of w.assigned(0, 'air')) if (['c130', 'c17'].includes(u.role)) u.readyAt = 500
    run(w, 64)
    const lift = w.s.orders.find((o) => o.rescue)
    expect(lift.via).toBe(way)
    const ids = w.s.units
      .filter((u) => u.order === lift.id && u.mode === 'cargo' && u.role === 'engineer')
      .map((u) => u.id)
    expect(ids).toHaveLength(2)
    w = restore(w)
    run(w, 390)
    expect(w.s.bases[1].occupied).toBeFalsy()
    expect(ids.every((id) => w.byId.get(id)?.base === 1)).toBe(true)
    expect(w.s.sites.filter((p) => p.base === 1 && p.hp < 100)).toEqual([])
  })
test('a full base receives real external fly-ins and visitors leave without changing the ledger', () => {
  const w = world(),
    b = occupy(w)
  for (const k of ['air', 'ground'])
    for (const h of [false, true])
      for (const slot of w.vacant(1, k, h)) {
        w.make(1, k, slot, k === 'ground' ? 'truck' : h ? 'uh60' : 'f16')
        w.s.arrived[k]++
      }
  const arrivals = { ...w.s.arrived }
  run(w, 4)
  expect(b.relief).toBe(0)
  expect(w.s.units.filter((u) => u.relief)).toHaveLength(4)
  run(w, 132)
  expect(b.occupied).toBeFalsy()
  expect(b.relief).toBe(4)
  run(w, 150)
  expect(w.s.units.some((u) => u.relief)).toBeFalsy()
  expect(w.s.arrived).toEqual(arrivals)
})
test('recall stays latched across landing, save and automatic scheduling', () => {
  let w = world()
  w.mass(false)
  run(w, 240)
  expect(w.s.recallComplete).toBeTruthy()
  w = restore(w)
  w.s.bases[0].floor = 5
  run(w, 90)
  expect(w.s.recall).toBe(true)
  expect(w.s.units.filter((u) => u.kind === 'air' && u.mode !== 'parked')).toHaveLength(0)
  w.s.recall = false
  run(w, 3)
  expect(w.s.units.some((u) => u.mode === 'queued')).toBe(true)
})
test('all three kinds of staff can take a new booking on their way back', () => {
  const w = world(false)
  const trucks = w.s.units.filter((u) => u.staff && u.base === 1)
  for (const d of trucks) Object.assign(d, { mode: 'returnStaff', x: d.x - 40 })
  const parked = w.assigned(1, 'air').filter((u) => u.mode === 'parked')
  parked[0].fuel = 20
  parked[1].arcs = 0
  parked.find((u) => u.heli).hp = 60
  planServices(w)
  expect(trucks.map((d) => d.service?.stage)).toEqual(['travel', 'travel', 'travel'])
  expect(new Set(trucks.map((d) => d.service.unit)).size).toBe(3)
})
test('simultaneous clips and bursts share actor slots across a load', () => {
  let w = world(false)
  w.raid('air', { air: 2 }, 0)
  const enemies = w.s.units.filter((u) => u.enemy)
  enemies.forEach((u, k) => Object.assign(u, { mode: 'flight', x: 410 + 30 * k, z: 20, y: 12 }))
  const mounts = w
    .assigned(0, 'ground')
    .filter((u) => ['shield', 'flak'].includes(u.role))
    .slice(0, 10)
  mounts.forEach((u, k) =>
    Object.assign(u, { role: k < 6 ? 'flak' : 'shield', x: 385 - k * 4, z: 20, h: 0, tilt: 0.3 }),
  )
  w.reindex()
  beginActions(w)
  w.encounter(w.s.raids[0])
  for (const v of enemies) {
    const row = mounts.filter((u) => u.track === v.id)
    expect(row).toHaveLength(3)
    expect(row.filter((u) => u.role === 'flak')).toHaveLength(2)
  }
  for (let i = 0; i < 8; i++) {
    w.s.t += 0.05
    stepBeats(w, 0.05)
  }
  expect(mounts.filter((u) => u.role === 'shield' && u.cool > 0).every((u) => u.cool < 5)).toBeTruthy()
  expect(w.s.clips.length).toBeGreaterThan(0)
  w = restore(w)
  w.encounter(w.s.raids[0])
  for (const v of enemies) expect(w.actions.get(v.id).size).toBeLessThanOrEqual(3)
})
test('returning escorts pass a queue of forty arrivals on every external link', () => {
  for (const r of roads.filter((r) => r.b >= fields.length)) {
    const w = world(false)
    w.raid('ground', { ground: 40, objective: 'base', mix: { truck: 40 } }, r.a)
    const raid = w.s.raids[0]
    raid.entry = r.b
    const column = w.s.units.filter((u) => u.enemy)
    for (const [j, u] of column.entries()) {
      Object.assign(u, nodes[r.b], { entry: r.b, at: j * 0.2, crossCountry: false })
      delete u.gate
    }
    const leaving = []
    for (let i = 0; i < 4; i++) {
      const u = w.make(r.a, 'ground', 0, 'truck')
      const s = r.length - 46 - i * 7
      setRoad(u, r.a, r.b)
      Object.assign(u, onRoad(r, s), { external: true, escort: 41000, entry: r.b, road: r.i, s, dir: 1 })
      leaving.push(u)
    }
    let closest = 100
    for (let step = 0; step < 20 * 36; step++) {
      w.step(0.05)
      for (const a of leaving)
        if (!a.gone) for (const v of column) if (v.mode !== 'waiting') closest = Math.min(closest, dist(a, v))
    }
    expect(closest).toBeGreaterThan(3.4)
    expect(leaving.every((u) => u.gone)).toBe(true)
    expect(column.every((u) => u.mode === 'road' && dist(u, nodes[r.b]) > 25)).toBe(true)
    w.validate()
  }
})
