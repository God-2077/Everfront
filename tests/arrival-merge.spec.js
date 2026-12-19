import { test, expect } from '@playwright/test'
import { Region, layout } from '../src/sim/region.js'
import { holdingPoint, slotPos, taxiPath } from '../src/sim/motion.js'
import { taxiRadius } from '../src/sim/streets.js'
import { dist } from '../src/sim/map.js'

const make = () => new Region({ pressure: 0, autoFlight: false, autoSupply: false })
const aircraft = (w, slot) => w.s.units.find((u) => u.base === 0 && u.kind === 'air' && u.slot === slot)

test('a preceding aircraft still rolling toward the far exit prevents a conflicting shortcut', () => {
  const w = make()
  const first = aircraft(w, 28)
  const next = aircraft(w, 32)
  for (const u of [first, next]) {
    Object.assign(u, {
      mode: 'approach',
      strip: 3,
      x: u === first ? 8 : -102.1,
      z: -138,
      h: 0,
      v: 10,
      path: [
        [89, -138, 0, 12],
        [105, -138, 0, 3],
      ],
    })
  }
  next.path.unshift([-102, -138, 0, 9])
  w.step(0.05)
  expect(next.path).toHaveLength(2)
  expect(next.exitX).toBeUndefined()
  for (let i = 0; i < 1600; i++) w.step(0.05)
  expect([first.mode, next.mode]).toEqual(['parked', 'parked'])
})

// Recreate the stopped pairs seen in seeded sustained raids. The second
// aircraft is on the perpendicular link, already within one step of contact.
for (const [strip, throughSlot, turningSlot] of [
  [1, 10, 5],
  [3, 28, 32],
  [4, 49, 53],
  [5, 75, 80],
]) {
  test('blocked merge clears and waiting flights land on strip ' + strip, () => {
    const w = make()
    const r = layout[0].strips[strip]
    const exit = strip === 1 ? 64 : r.w / 2
    const through = aircraft(w, throughSlot)
    const turning = aircraft(w, turningSlot)
    const gap = taxiRadius(through) + taxiRadius(turning)
    Object.assign(through, { x: exit + 0.4, z: r.lane, h: Math.PI, mode: 'taxiIn', strip })
    if (through.role === 'c17') {
      through.mode = 'liftPark'
      through.lift = { at: 0, base: 1, from: 0, leg: 2, started: true }
      w.s.bases[0].apron = through.id
    }
    Object.assign(turning, { x: exit, z: r.lane + gap, mode: 'taxiIn', strip })
    if (strip !== 1) turning.exitX = exit
    for (const u of [through, turning]) {
      const pad = slotPos(u)
      u.path = taxiPath(u, [
        [u.x, r.lane, 0, 3],
        [pad.x, r.lane, 0, 6],
        [pad.x, pad.z, 0, 2.5],
      ])
    }
    const waiting = w.s.units
      .filter(
        (u) =>
          u !== through &&
          u !== turning &&
          !u.base &&
          u.kind === 'air' &&
          slotPos(u).s === (strip === 1 ? 0 : strip) &&
          u.fast,
      )
      .slice(0, 5)
    expect(waiting).toHaveLength(5)
    waiting.forEach((u, i) =>
      Object.assign(u, holdingPoint(u), { mode: 'home', back: true, fuel: 25, y: 14 + i * 3, v: 14 }),
    )
    let closest = Infinity
    let firstClearance = Infinity
    for (let i = 0; i < 3200; i++) {
      w.step(0.05)
      closest = Math.min(closest, dist(through, turning))
      if (waiting.some((u) => u.mode === 'approach' && u.strip === strip))
        firstClearance = Math.min(firstClearance, w.s.t)
    }
    expect(firstClearance).toBeLessThan(15)
    expect(closest).toBeGreaterThanOrEqual(gap)
    expect([through, turning, ...waiting].every((u) => !u.dead && u.mode === 'parked')).toBe(true)
  })
}

test('the west stand can enter the runway without taxiing back against its queue', () => {
  const w = make()
  const head = aircraft(w, 11)
  const follower = aircraft(w, 0)
  Object.assign(head, {
    x: -62.32,
    z: -2.02,
    h: 0.33,
    mode: 'taxi',
    path: [
      [-62.1, -2, 0, 3],
      [-61, -2, 0, 5.5],
    ],
  })
  Object.assign(follower, { x: -58.65, z: -2, h: Math.PI, mode: 'taxi', path: [[-61, -2, 0, 5.5]] })
  for (let i = 0; i < 800; i++) w.step(0.05)
  expect([head.flown, follower.flown]).toEqual([1, 1])
})
