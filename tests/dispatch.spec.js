import { test, expect } from '@playwright/test'
import { Region, profile, fields, roads, sections, layout } from '../src/sim/region.js'
import { dist, groundPace, nodes, roadCost } from '../src/sim/map.js'
import { moveRoad, setRoad } from '../src/sim/motion.js'

const make = (auto = false) => new Region({ pressure: 0, autoFlight: auto, autoSupply: auto })
function run(w, seconds) {
  for (let j = 0; j < seconds * 20; j++) w.step(0.05)
  w.validate()
}
const strip = (w, i) => w.s.sites.find((p) => p.base === i && p.kind === 'strip')
for (const [type, n] of [
  ['plane', 3],
  ['heli', 2],
])
  test(type + ' collects real vehicles, waits for runway clearance and survives save/load', () => {
    let w = make()
    const id = w.order(1, 'ground', 3, 0, false, type)
    const cargo = w.s.units.filter((u) => u.order === id).map((u) => u.id)
    expect(cargo).toHaveLength(n)
    const aircraft = w.s.units.find((u) => u.lift)
    expect(aircraft.base).toBe(1)
    let visited = false,
      loaded = false
    for (let i = 0; i < 350; i++) {
      run(w, 1)
      if (aircraft.mode === 'loading' && dist(aircraft, fields[0]) < 100) visited = true
      if (aircraft.mode === 'liftCruise' && aircraft.lift.leg === 1) {
        loaded = true
        break
      }
    }
    expect(visited && loaded).toBeTruthy()
    expect(w.s.units.filter((u) => u.mode === 'cargo')).toHaveLength(n)
    const resumed = new Region({}, JSON.parse(JSON.stringify(w.s)))
    for (const g of resumed.assigned(1, 'ground')) if (g.role === 'engineer') resumed.loss(g)
    strip(resumed, 1).hp = 0
    // A fixed-wing carrier can now divert unless every nearby road is cut.
    if (type === 'plane')
      for (const seg of sections) if (seg.a === 1 || seg.b === 1) resumed.s.health[seg.i] = 0
    run(resumed, 265)
    expect(resumed.s.orders[0].arrived).toBe(0)
    expect(resumed.s.units.find((a) => a.id === aircraft.id).mode).toBe('liftCruise')
    strip(resumed, 1).hp = 1
    run(resumed, 155)
    expect(resumed.s.orders.length).toBe(0)
    expect(resumed.assigned(1, 'ground').filter((g) => cargo.includes(g.id))).toHaveLength(n)
    expect(resumed.s.units.find((a) => a.id === aircraft.id).mode).toBe('parked')
    expect(resumed.s.arrived.ground).toBe(0)
  })
test('loss of an airlift only costs vehicles already aboard, releasing both sets of slots', () => {
  for (const loaded of [false, true]) {
    const w = make()
    w.order(1, 'ground', 3, 0, false, 'plane')
    const carrier = w.s.units.find((u) => u.lift)
    run(w, loaded ? 265 : 20)
    expect(w.s.units.filter((u) => u.mode === 'cargo').length).toBe(loaded ? 3 : 0)
    w.loss(carrier)
    run(w, 30)
    expect(w.s.orders).toHaveLength(0)
    expect(w.s.casualties.ground).toBe(loaded ? 3 : 0)
    expect(w.room(1, 'ground')).toBe(layout[1].pads.length - 9)
    expect(w.s.units.some((u) => u.carrier && !u.dead)).toBeFalsy()
  }
})
test('zero runway triggers aid and job priority, with no change of crew before completion', () => {
  const w = make(true)
  const runway = strip(w, 1)
  const building = w.s.sites.find((p) => p.base === 1 && p.kind === 'hangar')
  w.damage(building)
  w.damage(runway, 100)
  w.s.priority = building.id
  run(w, 1)
  const b = w.s.bases[1]
  expect(b.level).toBe(5)
  expect(b.trapped).toBeGreaterThan(0)
  expect(w.s.orders.some((o) => o.base === 1 && o.kind === 'air' && o.total >= 5)).toBeTruthy()
  expect(w.s.units.filter((u) => u.cover === 1 && u.base !== 1).length).toBeGreaterThanOrEqual(10)
  const crew = w.s.jobs[runway.id]
  expect(crew).toBeTruthy()
  w.damage(roads[8])
  run(w, 9)
  expect(w.s.units.find((u) => u.id === crew).job).toBe(runway.id)
  run(w, 85)
  expect(runway.hp).toBe(100)
})
test('maximum readiness commits every aircraft and sends help even when ordered without a wave', () => {
  const w = make(true)
  w.s.bases[0].floor = 5
  run(w, 1)
  expect(w.assigned(0, 'air').every((u) => u.mode !== 'parked')).toBe(true)
  expect(new Set(w.s.units.filter((u) => u.cover === 0 && u.base !== 0).map((u) => u.base)).size).toBe(4)
  run(w, 330)
  expect(w.assigned(0, 'air').filter((u) => u.flown || u.id <= 2).length).toBe(76)
})
test('reported air units engage outside each base and retain the mission through withdrawal', () => {
  for (let i = 0; i < 5; i++) {
    const w = make(true)
    w.raid('air', { air: 5, objective: 'base' }, i)
    const r = w.s.raids[0]
    let met = false,
      pursuit = false
    for (let t = 0; t < 500 && w.s.raids.length; t++) {
      run(w, 1)
      const blue = w.s.units.filter((u) => u.contact === r.id && u.mode === 'flight' && !u.dead)
      const red = w.s.units.filter((u) => u.enemy && !u.dead && u.mode !== 'waiting')
      if (!met && red.some((u) => dist(u, fields[i]) < 120)) break
      expect(blue.length).toBeLessThanOrEqual(r.leave ? 8 : 10)
      if (!met && blue.some((a) => red.some((b) => dist(a, b) < 48))) {
        met = true
        // Force a withdrawal while the wave still exists, independent of random losses.
        r.until = w.s.t
      }
      if (r.leave && blue.some((u) => u.task === '持续追击')) pursuit = true
    }
    expect(met, fields[i].name).toBeTruthy()
    expect(pursuit, fields[i].name).toBeTruthy()
  }
})
test('custom joint incident respects the ground column access road', () => {
  const w = make()
  w.raid('mixed', { air: 7, ground: 5, objective: 'road' }, 1)
  const r = w.s.raids[0]
  expect(r.initial).toBe(12)
  run(w, 3)
  expect(r.phase).toBe('破坏道路')
  expect(sections[r.section].road).not.toBe(9)
  run(w, 230)
  expect(roads[9].sections.every((seg) => w.s.health[seg.i] === 2)).toBe(true)
  expect(w.s.events.some((e) => e.text.includes('道路受损'))).toBe(true)
})
test('a ruined section can be crossed off the carriageway and has an independent travel cost', () => {
  const w = make()
  const r = roads[9],
    seg = r.sections[1]
  const u = w.assigned(1, 'ground')[0]
  w.damage(seg)
  w.damage(seg)
  expect(roadCost(r, w.s.health)).toBeCloseTo(r.length + 3 * (seg.end - seg.start))
  setRoad(u, 1, 6)
  Object.assign(u, nodes[1])
  let crossed = false
  for (let k = 0; k < (roadCost(r, w.s.health) / (groundPace.road * profile(u).pace) + 1) * 20; k++) {
    if (moveRoad(w, u, 0.05)) break
    if (u.offroad) crossed = true
  }
  expect(crossed).toBeTruthy()
  expect(u.node).toBe(6)
  expect(u.blocked).toBeFalsy()
  expect(w.s.health[seg.i]).toBe(0)
})
test('external ground help waits briefly at a busy edge instead of taking a cross-map detour', () => {
  const w = make()
  w.raid('ground', { ground: 2, objective: 'base' }, 1)
  const eta = w.eta(1, 'ground')
  const id = w.sendBatch(1, 'ground', 1)
  const team = w.s.units.filter((u) => u.order === id || u.escort === id)
  expect(team.length).toBe(3)
  expect(team.every((u) => u.entry === 6 && u.at >= 42)).toBeTruthy()
  expect(eta).toBeLessThan(900)
  run(w, 43)
  expect(team.every((u) => u.mode === 'road')).toBeTruthy()
})
test('a borrowed repair crew keeps the job and follows the shorter road itinerary to an outer section', () => {
  const w = make()
  const road = roads[12].sections.at(-1)
  for (const u of w.assigned(4, 'ground').filter((u) => u.role === 'engineer')) w.loss(u)
  w.damage(road)
  w.s.settings.autoSupply = true
  w.jobs()
  const crew = w.s.units.find((u) => u.job === road.id)
  expect(crew.base).toBe(0)
  expect(crew.path.some(([x, z]) => x === nodes[4].x && z === nodes[4].z)).toBeTruthy()
  expect(crew.path.every((p) => p[3] <= groundPace.road)).toBeTruthy()
  run(w, 120)
  expect(crew.job).toBe(road.id)
  run(w, 1680)
  expect(w.s.health[road.i]).toBe(2)
})
test('legacy road state maps to one section and keeps a live repair reservation', () => {
  const w = make()
  w.damage(roads[1])
  run(w, 2)
  const snapshot = JSON.parse(JSON.stringify(w.s))
  snapshot.health.length = 13
  const v = new Region({ distance: 'far' }, snapshot)
  expect(v.s.health).toHaveLength(sections.length)
  expect(v.s.health.filter((n) => n !== 2)).toHaveLength(1)
  expect(v.s.jobs.r1).toBeTruthy()
  expect(v.s.settings.distance).toBe('far')
  run(v, Math.ceil(roads[1].length / groundPace.road) + 60)
  expect(v.s.health.every((h) => h === 2)).toBeTruthy()
})

test('direct ground transfer crosses open terrain without reserving a road or duplicating the unit', () => {
  const w = make()
  const id = w.order(2, 'ground', 1, 0, false, 'cross')
  const g = w.s.units.find((u) => u.order === id)
  run(w, 60)
  expect(g.mode).toBe('cross')
  const saved = w.orderInfo(w.s.orders[0])
  expect(saved.seconds).toBeGreaterThan(0)
  run(w, saved.seconds + 50)
  expect(g.base).toBe(2)
  expect(g.mode).toBe('idle')
  expect(w.s.arrived.ground).toBe(0)
})
test('manual missions may follow a roaming patrol or a convoy without visiting a base', () => {
  const w = make()
  const order = w.order(0, 'ground', 2)
  w.raid('air', { air: 1, objective: 'patrol' }, 1)
  w.raid('air', { air: 2, objective: 'column' }, 2)
  run(w, 3)
  const [patrol, column] = w.s.raids
  expect(w.s.units.find((u) => u.id === patrol.victim).mode).toBe('flight')
  const g = w.s.units.find((u) => u.id === column.victim)
  expect(g.order || g.escort).toBe(order)
  expect(dist(g, column.goal)).toBeLessThan(60)
  expect(dist(fields[2], column.goal)).toBeGreaterThan(1000)
})
