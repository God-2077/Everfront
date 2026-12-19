import { test, expect } from '@playwright/test'
import { Region, fields } from '../src/sim/region.js'
import { taxiRadius } from '../src/sim/streets.js'

const make = () => new Region({ pressure: 0, autoSupply: false, autoFlight: false })
test('heavy queue behind a stopped flak vehicle separates and restarts', async ({ page }, info) => {
  const world = make()
  const planes = world.s.units.filter((u) => !u.base && u.kind === 'air' && u.slot >= 7 && u.slot <= 10)
  const blocker = world.s.units.find((u) => !u.base && u.role === 'flak')
  const { x, z } = blocker
  Object.assign(blocker, { x: -9, z: -2 })
  for (const u of planes)
    Object.assign(u, { z: -2, mode: 'taxi', path: [[-61, -2, 0, 5.5]], h: Math.PI, back: true })
  let smallest = Infinity
  for (let i = 0; i < 280; i++) {
    world.step(0.05)
    for (const [j, u] of planes.entries()) {
      const v = planes[j + 1]
      if (v) smallest = Math.min(smallest, v.x - u.x - taxiRadius(u) - taxiRadius(v))
    }
  }
  expect(smallest).toBeGreaterThanOrEqual(0)
  expect(planes.every((u) => u.v === 0)).toBe(true)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  await view(page, info, world.s, planes[1].id, 'queue')
  Object.assign(blocker, { x, z })
  for (let i = 0; i < 1600; i++) world.step(0.05)
  expect(planes.every((u) => u.flown > 0)).toBe(true)
  expect(errors).toEqual([])
})

test('transport takes the outpost exit directly to unloading', async ({ page }, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  const w = make()
  w.order(1, 'ground', 3, 0, false, 'plane')
  const plane = w.s.units.find((u) => u.lift)
  const modes = []
  for (let i = 0; i < 11000 && plane.lift; i++) {
    w.step(0.05)
    if (plane.mode === 'loadTaxi' && plane.lift?.leg === 1 && plane.base === 1) {
      if (!modes.includes('exit')) await view(page, info, w.s, plane.id, 'exit')
      modes.push('exit')
      expect(plane.z).toBeGreaterThanOrEqual(fields[1].z + 6)
    }
    if (plane.mode === 'unloading' && !modes.includes('unload')) {
      await view(page, info, w.s, plane.id, 'unload')
      modes.push('unload')
    }
  }
  expect(modes).toContain('exit')
  expect(modes).toContain('unload')
  expect(plane.mode).toBe('parked')
  expect(w.s.orders).toHaveLength(0)
  expect(errors).toEqual([])
})

async function view(page, info, state, id, name) {
  await page.evaluate(
    ({ state, id }) => {
      const a = window.sandboxTest
      Object.assign(a.state(), state)
      a.command('focus', 'u' + id)
      a.camera(0, 73, 470)
      for (let i = 0; i < 15; i++) a.simulate(0)
    },
    { state, id },
  )
  await page.waitForTimeout(350)
  await page.screenshot({ path: info.outputPath(name + '.png') })
}

test('Songling transport and tanker clear the shared exit before returning to their stands', async ({
  page,
}, info) => {
  const w = make()
  const t = w.s.units.find((u) => u.role === 'kc46')
  const carrier = w.s.units.find((u) => u.role === 'c17')
  // Two landings already committed on parallel strips, as on a loaded save.
  Object.assign(carrier, {
    mode: 'liftFinal',
    x: 52,
    z: 8,
    h: 0,
    y: 0,
    v: 8,
    strip: 0,
    liftStripBase: 0,
    lift: { leg: 2, at: 1, base: 1, from: 0, started: true },
    path: [[61, 8, 0, 3]],
  })
  Object.assign(t, { mode: 'approach', x: 51, z: 22, h: 0, y: 0, v: 8, strip: 1, path: [[58, 22, 0, 3]] })
  w.s.bases[0].apron = carrier.id
  w.s.bases[0].exitOwner = carrier.id
  w.reindex()
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  let closest = Infinity,
    viewed = false
  for (let i = 0; i < 2000; i++) {
    w.step(0.05)
    closest = Math.min(closest, Math.hypot(t.x - carrier.x, t.z - carrier.z))
    if (!viewed && carrier.mode === 'loadTaxi' && carrier.z < 0) {
      await view(page, info, w.s, carrier.id, 'main-exit')
      viewed = true
    }
  }
  expect(viewed).toBe(true)
  expect(closest).toBeGreaterThanOrEqual(taxiRadius(carrier) + taxiRadius(t))
  expect([carrier.mode, t.mode]).toEqual(['parked', 'parked'])
})
