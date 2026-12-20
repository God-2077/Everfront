import { test, expect } from '@playwright/test'
import { Region, layout } from '../src/sim/region.js'
import { slotPos } from '../src/sim/motion.js'

const make = () => new Region({ pressure: 0, autoSupply: false, autoFlight: false }, null, 3701)
const restore = (w) => new Region({}, JSON.parse(JSON.stringify(w.s)))
function run(w, seconds) {
  for (let i = 0; i < seconds * 20; i++) w.step(0.05)
  w.validate()
}

test('empty helicopters recover at their own stands while a plane still owns the ramp', () => {
  let w = make()
  const plane = w.assigned(0, 'air').find((u) => u.slot === 75)
  w.sendBatch(1, 'ground', 1, 0, false, 'plane', plane)
  const team = w.assigned(0, 'air').filter((u) => u.role === 'uh60').slice(0, 2)
  const pad = layout[0].apron
  for (const [i, h] of team.entries()) {
    Object.assign(h, {
      mode: 'liftCruise',
      lift: { from: 0, base: 1, at: 1, leg: 2 },
      x: pad.x,
      z: pad.z + 12 * i,
      y: 19 - 4 * i,
      v: 9,
      fuel: 13,
    })
  }
  run(w, 5)
  w = restore(w)
  run(w, 15)
  for (const h of team) {
    const u = w.byId.get(h.id)
    const { x, z } = slotPos(h)
    expect(u).toMatchObject({ mode: 'parked', x, z, y: 0 })
    expect(u.lift).toBeUndefined()
    expect(u.fuel).toBeGreaterThan(0)
  }
  expect(w.s.bases[0].apron).toBe(plane.id)
  expect(w.s.collisions || 0).toBe(0)
})

test('an empty pickup can take off from its stand without taking the ramp from a plane', () => {
  const w = make()
  const plane = w.assigned(0, 'air').find((u) => u.slot === 75)
  w.sendBatch(1, 'ground', 1, 0, false, 'plane', plane)
  const id = w.order(0, 'ground', 1, 2, false, 'heli')
  const heli = w.s.units.find((u) => u.lift?.id === id)
  const cargo = w.s.units.find((u) => u.order === id)
  run(w, 5)
  expect(heli.mode).toBe('liftCruise')
  expect(w.s.bases[0].apron).toBe(plane.id)
  run(w, 450)
  expect(heli.mode).toBe('parked')
  expect(cargo.base).toBe(0)
  expect(w.s.collisions || 0).toBe(0)
})

for (const resume of [false, true]) {
  test('waiting helicopters unload in arrival order ' + (resume ? 'after reload' : 'in a fresh game'), () => {
    let w = make()
    w.order(0, 'ground', 6, -1, false, 'heli')
    // On a fresh run the later arrival steps just after the release. On
    // reload it steps first, so only saved arrival times preserve the order.
    const flights = w.s.units.filter((u) => u.lift)
    const [first, owner, last] = resume ? [flights[1], flights[2], flights[0]] : flights
    const { x, z } = layout[0].apron
    Object.assign(owner, { mode: 'liftFinal', x, z, y: 4, v: 0, path: [[x, z, 0, 2.5]] })
    Object.assign(first, { mode: 'liftCruise', x: x - 12, z, y: 16, v: 9, h: 0 })
    Object.assign(last, { mode: 'liftCruise', x: x + 33, z, y: 10, v: 9, h: Math.PI })
    w.s.bases[0].apron = owner.id
    w.reindex()
    run(w, 3)
    expect(first.task).toBe('盘旋等待装卸区')
    expect(last.task).toBe('盘旋等待装卸区')
    if (resume) w = restore(w)
    const owners = []
    for (let i = 0; i < 1200; i++) {
      w.step(0.05)
      const id = w.s.bases[0].apron
      if (id && id !== owners.at(-1)) owners.push(id)
    }
    w.validate()
    expect(owners).toEqual([owner.id, first.id, last.id])
    expect(w.s.arrived.ground).toBe(6)
    expect(w.s.orders).toHaveLength(0)
    expect(w.s.bases[0].apron).toBeUndefined()
    expect(w.s.collisions || 0).toBe(0)
  })
}
