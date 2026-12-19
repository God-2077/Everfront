import { test, expect } from '@playwright/test'
import { Region, fields } from '../src/sim/region.js'
import { taxiRadius } from '../src/sim/streets.js'
import { holdingPoint } from '../src/sim/motion.js'

const make = () => new Region({ pressure: 0, autoSupply: false, autoFlight: false })
test('Songling north arrivals resume while the carrier is still taxiing to cargo', async ({ page }, info) => {
  const w = new Region({ pressure: 0, autoSupply: false, autoFlight: false }, null, 123)
  const aircraft = w.s.units.filter((u) => !u.base && u.kind === 'air')
  const carrier = aircraft.find((u) => u.slot === 75)
  w.sendBatch(1, 'ground', 1, 0, false, 'plane', carrier)
  const team = aircraft.filter((u) => u.slot >= 80 && u.slot <= 85)
  expect(team).toHaveLength(6)
  team.forEach((u, i) =>
    Object.assign(u, holdingPoint(u), { mode: 'home', back: true, fuel: 25, y: 14 + i * 2, v: 14 }),
  )
  for (let i = 0; i < 400; i++) w.step(0.1)
  expect(team.every((u) => u.mode === 'home')).toBe(true)
  for (let i = 0; i < 200; i++) w.step(0.1)
  expect(carrier.mode).toBe('loadTaxi')
  expect(w.s.bases[0].apron).toBe(carrier.id)
  const cleared = team.find((u) => u.mode === 'approach' && u.strip === 5)
  expect(cleared).toBeTruthy()
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  await view(page, info, w.s, cleared.id, 'north-arrivals')
  await page.getByRole('button', { name: '观察指南' }).click()
  const link = page.locator('.guide a')
  await expect(link).toHaveAttribute('href', 'https://github.com/God-2077/everfront')
  await expect(link).toHaveAttribute('target', '_blank')
  await link.scrollIntoViewIfNeeded()
  await expect(link).toBeInViewport()
  for (let i = 0; i < 1500; i++) w.step(0.1)
  expect(team.every((u) => u.mode === 'parked' && !u.dead)).toBe(true)
  expect(w.s.collisions || 0).toBe(0)
})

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

test('apron truck passes a departing E-3 and the aircraft can return to its narrow stand', async ({
  page,
}, info) => {
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  for (let i = 0; i < 5; i++) {
    const w = make()
    const compact = w.s.units.find((v) => v.kind === 'air' && !v.base && v.slot === 3)
    const u = w.s.units.find((v) => !v.base && v.role === 'e3')
    const d = w.s.units.find((v) => !v.base && v.role === 'truck')
    const { x, z, slot } = compact
    Object.assign(compact, { x: u.x, z: u.z, slot: u.slot })
    const dest = [d.x, d.z, 0, 3]
    // Simulate an older save with the truck already close to the wing.
    Object.assign(d, {
      mode: 'round',
      x: x + 2.1,
      z: z + (i === 0 ? 3.1 : 3.8),
      path: [[x + i * 4 - 9, -28, 0, 3], dest],
    })
    Object.assign(u, { x, z, slot, mode: 'queued', at: 0, back: true })
    let min = Infinity
    for (let j = 0; j < 2800; j++) {
      w.step(0.05)
      min = Math.min(min, Math.hypot(u.x - d.x, u.z - d.z))
      if (i === 2 && j === 60) await view(page, info, w.s, u.id, 'clearing')
    }
    expect(min).toBeGreaterThanOrEqual(i === 0 ? Math.hypot(2.1, 3.1) : 4)
    expect(u.flown).toBe(1)
    expect(u.mode).toBe('parked')
    expect([u.x, u.z]).toEqual([x, z])
    expect(Math.hypot(d.x - dest[0], d.z - dest[1])).toBeLessThan(0.1)
    if (i === 2) await view(page, info, w.s, u.id, 'returned')
  }
})

test('replacement E-3 prefers a wide stand over the first available compact stand', () => {
  const w = make()
  const fighter = w.s.units.find((u) => !u.base && u.kind === 'air' && u.slot === 3)
  const radar = w.s.units.find((u) => u.role === 'e3')
  w.loss(radar)
  w.loss(fighter)
  w.sendBatch(0, 'air', 1, -1)
  const incoming = w.s.units.find((v) => v.external && v.role === 'e3')
  expect(incoming.slot).toBe(radar.slot)
})
