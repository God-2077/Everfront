import { test, expect } from '@playwright/test'
import { Region, space, issue, fields, coverage, layout } from '../src/sim/region.js'
import { dist, point } from '../src/sim/map.js'
import { updateControl, highPatrol, levelsOfPressure } from '../src/sim/campaign.js'
import { spend } from '../src/sim/stores.js'
import { progress } from '../src/sim/support.js'

function build() {
  return new Region({ autoSupply: false, autoFlight: false, pressure: 0 })
}
const reload = (w) => new Region({}, JSON.parse(JSON.stringify(w.s)))
function run(w, seconds) {
  for (let j = 0; j < seconds * 20; j++) w.step(0.05)
  w.validate()
}
test('separate limits, mixed rosters, queues, loss and reload', () => {
  let w = build()
  expect(w.raid('mixed', { ground: 121, air: 1 }, 0)).toBe(false)
  expect(w.raid('air', { air: 7, mix: { f22: 6 } }, 1)).toBe(false)
  for (let i = 0; i < 3; i++)
    expect(
      w.raid(
        'mixed',
        {
          ground: 120,
          air: 120,
          formation: 'split',
          escort: true,
          mix: { f16: 92, bomber: 24, e3: 4, truck: 40, guard: 40, shield: 20, flak: 20 },
        },
        i,
      ),
    ).toBeTruthy()
  expect(space(w.s)).toEqual({ air: 0, ground: 0 })
  expect(w.raid('air', 1, 2)).toBe(false)
  expect(w.s.units.filter((u) => u.enemy && u.role === 'e3')).toHaveLength(12)
  expect(w.s.raids[0].groups).toBe(5)
  run(w, 2)
  w = reload(w)
  w.loss(w.s.units.find((u) => u.enemy && u.mode === 'flight'))
  expect(space(w.s)).toEqual({ air: 1, ground: 0 })
  expect(w.raid('air', { air: 1 }, 1)).toBeTruthy()
  run(w, 2)
})
test('ground crews reserve workstations, animate doors, finish and release after save', () => {
  let w = build()
  const jet = w.s.units.find((u) => u.mode === 'parked' && u.fast)
  const car = w.s.units.find((u) => u.kind === 'ground')
  const heli = w.s.units.find((u) => u.heli)
  Object.assign(jet, { hp: 38, fuel: 25, arcs: 0, rounds: 0 })
  Object.assign(car, { hp: 55, fuel: 22, arcs: 0 })
  Object.assign(heli, { hp: 51, fuel: 30 })
  run(w, 1)
  expect(jet.service.type).toBe('hangar')
  expect(heli.service.type).toBe('maint')
  expect(car.service.type).toBe('shop')
  let opened = false,
    working = false
  for (let j = 0; j < 90; j++) {
    run(w, 1)
    opened ||= w.s.sites.some((p) => p.kind === 'hangar' && p.door > 0.95)
    if (jet.service?.stage === 'work') {
      working = true
      expect(progress(jet).eta).toBeGreaterThan(0)
      break
    }
  }
  expect(opened && working).toBeTruthy()
  w = reload(w)
  run(w, 290)
  for (const id of [jet.id, car.id, heli.id]) {
    const u = w.byId.get(id)
    expect(u.service).toBeUndefined()
    expect(u.hp).toBe(100)
    expect(u.fuel).toBeGreaterThan(u.tank * 0.95)
    expect(u.arcs).toBe(u.maxArcs)
    expect(u.rounds).toBe(u.maxRounds)
  }
  expect(w.s.sites.every((p) => !p.door)).toBeTruthy()
  expect(w.s.units.filter((u) => u.staff && u.capacity && u.stock < u.capacity).length).toBeGreaterThan(0)
})
test('a stocked support vehicle can dispatch while the station fuel depot is offline', () => {
  const w = build()
  const u = w.assigned(1, 'air').find((u) => u.mode === 'parked')
  const truck = w.s.units.find((v) => v.base === 1 && v.role === 'fueler')
  w.s.sites.find((p) => p.kind === 'fuel' && p.base === 1).hp = 0
  u.fuel = 10
  run(w, 1)
  expect(u.service.driver).toBe(truck.id)
})

test('physical stocks, damaged depot, loss of a booked vehicle, requeue and replacement', () => {
  const w = build(),
    u = w.assigned(1, 'air').find((u) => u.mode === 'parked'),
    depot = w.s.sites.find((p) => p.kind === 'fuel' && p.base === 1)
  const d = w.s.units.find((v) => v.base === 1 && v.role === 'fueler')
  u.fuel = 10
  depot.hp = 0
  d.stock = 0
  run(w, 1)
  expect(u.waitFor).toBe('fueler')
  expect(u.service).toBeUndefined()
  depot.hp = 100
  d.stock = d.capacity
  run(w, 2)
  expect(u.service.driver).toBe(d.id)
  w.loss(d)
  run(w, 1)
  expect(u.service).toBeUndefined()
  expect(u.waitFor).toBe('fueler')
  expect(w.s.casualties.ground).toBe(0)
  w.s.settings.autoSupply = true
  run(w, 25)
  expect(w.s.units.some((v) => v.role === 'fueler' && v.replacement && v.base === 1)).toBeTruthy()
})
test('tanker services a moving receiver and spent reserves can be refilled at its stand', () => {
  const w = build(),
    u = w.s.units[0],
    tank = w.s.units.find((v) => v.role === 'kc46')
  w.s.settings.autoFlight = true
  Object.assign(u, { fuel: 39, x: 460, z: -120, h: 1.5 })
  run(w, 1)
  expect(u.refuel).toBe(tank.id)
  run(w, 100)
  expect(tank.stock).toBeLessThan(tank.capacity)
  expect(u.fuel).toBeGreaterThan(65)
  expect(u.refuel).toBeUndefined()
})
test('tanker boom deploys after rendezvous and retracts before returning', () => {
  const w = build(),
    u = w.s.units[0],
    tank = w.s.units.find((v) => v.role === 'kc46')
  w.s.settings.autoFlight = true
  Object.assign(u, { fuel: 39, x: 460, z: -120, h: 1.5 })
  run(w, 1)
  expect(u.refuel).toBe(tank.id)
  expect(tank.boom || 0).toBe(0)
  let deploying = false
  for (let j = 0; j < 2000 && !u.docked; j++) {
    w.step(0.05)
    if (tank.boom > 0 && tank.boom < 1) deploying = true
  }
  expect(deploying).toBe(true)
  expect(tank.boom).toBe(1)
  expect(u.docked).toBe(true)
  let retracting = false,
    earlyReturn = false
  for (let j = 0; j < 2400 && (u.refuel || tank.boom > 0); j++) {
    w.step(0.05)
    if (!u.refuel && tank.boom > 0) {
      retracting = true
      if (tank.back) earlyReturn = true
    }
  }
  expect(retracting).toBe(true)
  expect(earlyReturn).toBe(false)
  expect(tank.boom).toBe(0)
  expect(tank.back).toBe(true)
  expect(u.refuel).toBeUndefined()
})
test('player commands move either side in batches and release to AI', () => {
  const w = build()
  const group = w.assigned(0, 'ground').slice(0, 4)
  const ids = group.map((u) => u.id)
  const goal = point(-130, 110)
  expect(issue(w, ids, 'move', goal)).toBe(4)
  for (let j = 0; j < 100; j++) {
    run(w, 1)
    for (const a of group) for (const b of group) if (a !== b) expect(dist(a, b)).toBeGreaterThan(3.4)
  }
  expect(group.every((u) => dist(u, goal) < 15)).toBeTruthy()
  expect(issue(w, ids, 'auto')).toBe(4)
  expect(group.every((u) => !u.manual)).toBeTruthy()
  w.raid('mixed', { air: 2, ground: 3, side: 'west' }, 0)
  run(w, 2)
  const visitors = w.s.units.filter((u) => u.enemy)
  expect(
    issue(
      w,
      visitors.map((u) => u.id),
      'patrol',
      point(-10000, 1200),
    ),
  ).toBe(5)
  run(w, 1)
  expect(visitors.every((u) => u.manual?.action === 'patrol')).toBeTruthy()
  expect(issue(w, [1], 'intercept', null, visitors[0].id)).toBe(0)
  expect(issue(w, [1, 2], 'intercept', null, visitors[0].id)).toBe(2)
  run(w, 1)
  expect(w.s.units[0].manual.joined).toBeTruthy()
  issue(w, [1, 2], 'return')
  run(w, 1)
  expect(w.s.units[0].back).toBeTruthy()
})
test('legacy support migration is idempotent and sensor display reads live state', () => {
  const w = build(),
    s = w.s
  s.units = s.units.filter((u) => !u.staff)
  s.sites = s.sites.filter((p) => !['store', 'shop', 'fuel'].includes(p.kind))
  delete s.serviceVersion
  for (const u of s.units) {
    delete u.fuel
    delete u.arcs
    delete u.rounds
  }
  const r = reload(reload(w))
  r.validate()
  expect(r.s.units.filter((u) => u.staff).length).toBe(layout.flatMap((l) => l.bays).length)
  const radar = r.s.sites.find((p) => p.kind === 'radar'),
    before = coverage(radar)
  radar.hp = 73
  expect(coverage(radar)).toBeLessThan(before)
  radar.hp = 0
  expect(coverage(radar)).toBe(0)
  const eye = r.s.units.find((u) => u.role === 'e3')
  expect(coverage(eye)).toBe(0)
  eye.mode = 'flight'
  expect(coverage(eye)).toBeGreaterThan(before)
})
test('disabled actors cannot spend points, withdrawing columns can still react and run dry', () => {
  const w = build()
  w.raid('ground', { ground: 2, mix: { flak: 2 } }, 0)
  const u = w.s.units.find((v) => v.enemy),
    r = w.s.raids[0]
  const jet = w.s.units[0]
  Object.assign(u, { mode: 'exitCross', x: jet.x + 25, z: jet.z, leaving: true })
  r.leave = true
  w.encounter(r)
  expect(u.track).toBeTruthy()
  u.rounds = 1
  expect(spend(u, 'rounds')).toBe(true)
  expect(spend(u, 'rounds')).toBe(false)
  expect(u.rounds).toBe(0)
  jet.fuel = 0.00001
  run(w, 0.3)
  expect(jet.dead).toBeTruthy()
})
test('high readiness retains a minority at home and dispatches patrols across regions', () => {
  const w = build(),
    b = w.s.bases[0],
    group = w.assigned(0, 'air').slice(0, 24)
  b.level = 5
  for (const u of group) Object.assign(u, { mode: 'flight', since: 0, duration: 240, cover: 0 })
  highPatrol(w, 0, b, group, false)
  expect(group.filter((u) => u.cover === 0)).toHaveLength(6)
  expect(new Set(group.filter((u) => u.cover == null).map((u) => u.wing)).size).toBeGreaterThanOrEqual(4)
})
test('all stations can be overrun, standing down alone cannot restore them', () => {
  const w = build()
  expect(levelsOfPressure.length).toBe(7)
  for (const [i, p] of fields.entries()) {
    w.raid('ground', { ground: 70 }, i)
    const id = w.s.raids.at(-1).id
    w.s.units
      .filter((u) => u.wing === id)
      .forEach((u, j) => Object.assign(u, { mode: 'raid', x: p.x + j * 4, z: p.z }))
  }
  for (let i = 0; i < 60; i++) updateControl(w)
  expect(w.s.bases.every((b) => b.occupied)).toBeTruthy()
  w.s.units = w.s.units.filter((u) => !u.enemy)
  w.s.raids = []
  for (let i = 0; i < 70; i++) updateControl(w)
  expect(w.s.bases.every((b) => b.occupied)).toBeTruthy()
  for (const i of fields.keys()) w.order(i, 'air', 4)
  run(w, 320)
  expect(w.s.bases.every((b) => !b.occupied)).toBeTruthy()
})

test('all five maintenance queues drain after simultaneous damage to every ground unit', () => {
  const w = new Region({ autoSupply: false, autoFlight: false, pressure: 0 }, null, 401)
  const cars = w.s.units.filter((u) => u.kind === 'ground')
  const group = cars.filter((u) => !u.staff)
  expect(group).toHaveLength(88)
  for (const u of group) Object.assign(u, { hp: 75, fuel: 23, rounds: 0, arcs: 0 })
  let gap = Infinity
  for (let second = 0; second < 2700; second++) {
    for (let i = 0; i < 20; i++) w.step(0.05)
    for (let i = 0; i < cars.length; i++)
      for (let j = i + 1; j < cars.length; j++) {
        const u = cars[i],
          v = cars[j]
        if (u.base === v.base) gap = Math.min(gap, (u.x - v.x) ** 2 + (u.z - v.z) ** 2)
      }
    if (
      group.every((u) => u.hp === 100 && !u.waitFor && u.arcs === u.maxArcs && u.rounds === u.maxRounds) &&
      cars.every((u) => u.mode === 'idle' && !u.service)
    )
      break
  }
  w.validate()
  expect(Math.sqrt(gap)).toBeGreaterThan(3.4)
  expect(cars.filter((u) => u.dead || u.waitFor || u.service || u.mode !== 'idle').map((u) => u.id)).toEqual(
    [],
  )
  expect(
    group
      .filter(
        (u) => u.hp !== 100 || u.arcs !== u.maxArcs || u.rounds !== u.maxRounds || u.fuel < 0.8 * u.tank,
      )
      .map((u) => u.id),
  ).toEqual([])
})
