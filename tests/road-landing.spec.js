import { test, expect } from '@playwright/test'
import { Region, layout } from '../src/sim/region.js'
import { dist, roads } from '../src/sim/map.js'
import { landingSite, roadPoint, inLandingZone } from '../src/sim/road-landing.js'
import { setRoad } from '../src/sim/motion.js'
import { obstacles } from '../src/sim/streets.js'

const make = (auto = false) => new Region({ pressure: 0, autoFlight: auto, autoSupply: auto }, null, 881)
function until(w, seconds, done) {
  for (let j = 0; j < seconds * 20; j++) {
    w.step(0.05)
    if (done()) {
      w.validate()
      return
    }
  }
  throw Error('time limit at ' + w.s.t + ' ' + JSON.stringify(w.s.units.filter((u) => u.lift)))
}
function disable(w, base) {
  for (const p of w.s.sites) if (p.base === base && p.kind === 'strip') p.hp = 0
  for (const u of w.assigned(base, 'ground')) if (u.role === 'engineer') w.loss(u)
}
test('two vehicles behind 27L can exit the barracks corner after a reload', () => {
  const w = make()
  const [a, b] = w.assigned(0, 'ground').slice(22, 24)
  Object.assign(a, { mode: 'parking', x: 46.81, z: 37.21, role: 'truck' })
  Object.assign(b, { mode: 'parking', x: 47.1, z: 40.71, role: 'engineer' })
  const copy = new Region({}, JSON.parse(JSON.stringify(w.s)))
  const pair = [a, b].map((u) => copy.s.units.find((v) => v.id === u.id))
  let last = pair.map((u) => ({ ...u }))
  until(copy, 65, () => {
    for (const [i, u] of pair.entries()) {
      if (dist(u, last[i]) > 0.251 || dist(pair[0], pair[1]) < 3.44) throw Error('spacing')
      for (const wall of obstacles[0])
        if (!wall.pad && Math.abs(u.x - wall.x) < wall.a && Math.abs(u.z - wall.z) < wall.b)
          throw Error('building intersection')
    }
    last = pair.map(({ x, z }) => ({ x, z }))
    return pair.every((u) => u.mode === 'idle')
  })
  for (const u of pair) expect(dist(u, layout[0].pads[u.slot])).toBeLessThan(0.04)
})

test('regional rescue flies engineers onto a half-intact road and restores a disabled field', () => {
  const w = make(true)
  disable(w, 2)
  const runway = w.s.sites.find((p) => p.base === 2 && p.kind === 'strip')
  for (const r of roads)
    if (r.a === 2 || r.b === 2) w.s.health[(r.a === 2 ? r.sections[0] : r.sections.at(-1)).i] = 1
  until(w, 10, () => w.s.orders.some((o) => o.rescue && o.base === 2))
  const o = w.s.orders.find((o) => o.rescue && o.base === 2)
  expect(o.via).toBe('plane')
  const pilot = w.s.units.find((u) => u.id === o.transport)
  const cargo = w.s.units.filter((u) => u.order === o.id)
  until(w, 340, () => pilot.mode === 'unloading')
  expect(w.s.health[pilot.lift.diversion.section]).toBe(1)
  expect(pilot.y).toBe(0)
  until(w, 15, () => cargo.every((g) => g.mode === 'road'))
  expect(o.arrived).toBe(0)
  until(w, 350, () => runway.hp === 100 && pilot.mode === 'parked')
  expect(o.arrived).toBe(cargo.length)
  expect(w.s.casualties.air).toBe(0)
})

test('external carrier waves off, reloads on final and unloads before through traffic resumes', () => {
  let w = make()
  disable(w, 0)
  const id = w.order(0, 'ground', 3, -1, false, 'plane')
  const pilot = () => w.s.units.find((u) => u.lift?.id === id)
  until(w, 240, () => pilot()?.mode === 'liftFinal')
  const lost = pilot().lift.diversion
  w.s.health[lost.section] = 0
  w.step(0.05)
  expect(pilot().mode).toBe('liftCruise')
  until(w, 180, () => pilot()?.mode === 'liftFinal')
  w = new Region({}, JSON.parse(JSON.stringify(w.s)))
  const u = pilot(),
    p = u.lift.diversion
  expect(p.section).not.toBe(lost.section)
  const r = roads[p.road]
  const truck = w.make(0, 'ground', 0, 'truck')
  setRoad(truck, p.dir > 0 ? r.b : r.a, 0)
  Object.assign(truck, roadPoint(p, 110), {
    road: p.road,
    s: p.s + p.dir * 110,
    dir: -p.dir,
    external: true,
    escort: 9999,
    entry: 0,
  })
  let held = false,
    stop = false
  until(w, 200, () => {
    if (u.lift.diversion && inLandingZone(p, truck.x, truck.z)) throw Error('live traffic on landing strip')
    if (!truck.v && u.mode === 'liftFinal') held = true
    if (u.mode === 'unloading') {
      stop = true
      if (dist(u, p) > 0.01 || u.y > 0 || w.s.arrived.ground) throw Error('unloading')
    }
    return w.s.arrived.ground === 3 && truck.gone
  })
  expect(held && stop).toBe(true)
  until(w, 250, () => u.gone)
  expect(w.s.orders).toHaveLength(0)
  expect(landingSite(w.s, 0, true)).toBeTruthy()
})

test('a grounded carrier releases the road until repairs and traffic clearance', () => {
  const w = make()
  disable(w, 0)
  w.order(0, 'ground', 2, -1, false, 'plane')
  const u = w.s.units.find((v) => v.lift)
  until(w, 240, () => u.mode === 'unloading')
  const p = u.lift.diversion
  w.s.health[p.section] = 0
  until(w, 12, () => u.lift.awaitRepair)
  expect(u.y).toBe(0)
  expect(w.s.units.some((v) => v.carrier === u.id)).toBe(false)
  const r = roads[p.road]
  const truck = w.make(0, 'ground', 0, 'truck')
  setRoad(truck, p.dir > 0 ? r.b : r.a, 0)
  Object.assign(truck, roadPoint(p, 110), {
    road: p.road,
    s: p.s + p.dir * 110,
    dir: -p.dir,
    external: true,
    escort: 9999,
    entry: 0,
  })
  until(w, 25, () => inLandingZone(p, truck.x, truck.z))
  w.s.health[p.section] = 1
  w.step(0.05)
  expect(u.task).toBe('等待公路净空')
  until(w, 90, () => !u.lift.diversion)
  expect(u.y).toBeGreaterThan(5)
})
