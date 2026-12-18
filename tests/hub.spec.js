import { test, expect } from '@playwright/test'
import { Region, layout, saveVersion } from '../src/sim/region.js'
import { cueMount, stepBeats, beginActions } from '../src/sim/beats.js'
import { updatePulses } from '../src/sim/pulses.js'
function build(autoSupply = false) {
  return new Region({ pressure: 0, autoFlight: false, autoSupply }, null, 8701)
}
function run(w, t) {
  for (let i = 0; i < 20 * t; i++) w.step(0.05)
  w.validate()
}
test('crews divide simultaneous repairs and take another job before returning', () => {
  const w = build(),
    s = w.s
  expect(s.bases.map((_, i) => w.assigned(i, 'ground').filter((u) => u.role === 'engineer').length)).toEqual([
    8, 2, 2, 2, 2,
  ])
  expect(layout[0].stands).toHaveLength(99)
  const sites = s.sites.filter((p) => p.base === 1).slice(0, 3)
  sites.forEach((p) => (p.hp = 96))
  w.jobs()
  const ids = Object.values(s.jobs)
  expect(new Set(ids).size).toBe(2)
  const crew = w.byId.get(ids[0]),
    job = crew.job
  w.repair(crew, 1)
  expect(crew.mode).toBe('job')
  expect(crew.job).not.toBe(job)
  expect(s.jobs[crew.job]).toBe(crew.id)
})
for (const role of ['shield', 'battery', 'flak'])
  test(role + ' can track and expend ammunition until physical service', () => {
    const w = build(),
      s = w.s
    const u = (role === 'battery' ? s.sites : s.units).find((u) => u.role === role)
    w.raid('air', { air: 1 }, 0)
    const e = s.units.find((u) => u.enemy)
    Object.assign(e, { mode: 'flight', x: u.x + 34, z: u.z, y: 10 })
    const key = role === 'flak' ? 'rounds' : 'arcs'
    Object.assign(u, { waitFor: 'ammo', mount: 0, tilt: 0.24, cool: 0, [key]: role === 'flak' ? 110 : 4 })
    w.reindex()
    for (const stage of ['queued', 'travel', 'work']) {
      s.t += 6
      beginActions(w)
      if (stage !== 'queued') u.service = { type: 'ammo', stage }
      const n = u[key]
      cueMount(w, u, e)
      for (let j = 0; j < 20; j++) {
        s.t += 0.05
        stepBeats(w, 0.05)
        updatePulses(w, 0.05)
      }
      if (stage === 'work') expect(u[key]).toBe(n)
      else expect(u[key]).toBeLessThan(n)
    }
  })
test('satellite requests preserve donor minimums and reserve available units only once', () => {
  const w = build(),
    s = w.s
  const count = s.units.length
  const id = w.order(2, 'ground', 4, -1)
  expect(id).toBeTruthy()
  expect(s.orders.every((o) => o.from >= 0)).toBe(true)
  expect(s.units).toHaveLength(count)
  expect(s.units.filter((u) => u.order && u.dest === 2)).toHaveLength(4)
  expect(
    w.assigned(0, 'ground').filter((u) => !u.order && u.role === 'engineer').length,
  ).toBeGreaterThanOrEqual(3)
  w.validate()
})
test('command succession, stranded engineers and order deduplication', () => {
  const w = build(true),
    s = w.s
  for (const p of s.sites) if (p.base === 0 && p.kind === 'tower') p.hp = 0
  const target = s.sites.find((p) => p.kind === 'strip' && p.base === 2)
  target.hp = 0
  for (const u of w.assigned(2, 'ground').filter((u) => u.role === 'engineer')) w.loss(u)
  w.coordinate()
  expect(s.command).toBe(1)
  expect(s.orders.filter((o) => o.rescue && o.base === 2 && !o.transport)).toHaveLength(1)
  s.t += 28
  w.coordinate()
  expect(s.orders.filter((o) => o.rescue && o.base === 2)).toHaveLength(1)
})
test('external cargo and carrier stay off strength and share losses across reload', () => {
  let w = build()
  expect(() => new Region({}, { ...w.s, version: saveVersion - 1 })).toThrow()
  w.s.bases[0].threat = 8
  const id = w.order(0, 'ground', 7, -1, false, 'auto')
  expect(w.s.orders.map((o) => [o.via || 'road', o.total])).toEqual([
    ['plane', 3],
    ['heli', 2],
    ['road', 2],
  ])
  run(w, 6)
  expect(w.s.units.filter((u) => u.screen && !u.aidExit)).toHaveLength(2)
  w = new Region({}, JSON.parse(JSON.stringify(w.s)))
  const s = w.s,
    o = s.orders.find((o) => o.id === id)
  const carrier = w.byId.get(o.transport)
  w.loss(carrier)
  expect(o.lost).toBe(3)
  expect(s.transitLoss).toBe(4)
  expect(s.arrived.ground).toBe(0)
  expect(s.orders).toHaveLength(2)
  w.validate()
})
test('mixed cargo arrives, unloads and returns through the edge', () => {
  const w = build()
  w.order(0, 'ground', 7, -1, false, 'auto')
  run(w, 1200)
  expect(w.s.orders).toHaveLength(0)
  expect(w.s.units.filter((u) => u.lift?.visitor)).toHaveLength(0)
  expect(w.s.arrived.ground).toBe(7)
})
test('same-batch transports fly together, serialize unloading and clear the apron', () => {
  const w = build()
  w.order(0, 'ground', 6, -1, false, 'plane')
  const [lead, wing] = w.s.units.filter((u) => u.lift)
  expect(wing.lift.leader).toBe(lead.id)
  run(w, 68)
  const d = Math.hypot(lead.x - wing.x, lead.z - wing.z)
  expect(d).toBeGreaterThan(6)
  expect(d).toBeLessThan(80)
  run(w, 580)
  expect(w.s.arrived.ground).toBe(6)
  expect(w.s.bases[0].apron).toBeUndefined()
  expect(w.s.units.filter((u) => u.lift)).toEqual([])
})
test('northern transport starts clear of service parking and completes its mission', () => {
  const w = build()
  for (const u of w.assigned(0, 'air')) if (u.slot < 75) u.readyAt = 999
  for (const i of [1, 2, 3, 4]) for (const u of w.assigned(i, 'air')) u.readyAt = 999
  const id = w.order(1, 'ground', 2, 0, false, 'plane')
  const pilot = w.byId.get(w.s.orders.find((o) => o.id === id).transport)
  expect(pilot.slot).toBeGreaterThanOrEqual(75)
  run(w, 840)
  expect(pilot.mode).toBe('parked')
  expect(w.s.orders).toEqual([])
  expect(w.s.casualties.air).toBe(0)
})
