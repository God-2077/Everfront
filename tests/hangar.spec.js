import { test, expect } from '@playwright/test'
import { Region, layout } from '../src/sim/region.js'
import { dist } from '../src/sim/map.js'
import { taxiRadius } from '../src/sim/streets.js'
const make = () => new Region({ autoSupply: false, autoFlight: false, pressure: 0 })
const reload = (w) => new Region({}, JSON.parse(JSON.stringify(w.s)))

test('simultaneous fixed-wing maintenance across all fields clears after reload', () => {
  let w = make()
  const aircraft = () => w.s.units.filter((u) => u.kind === 'air' && !u.heli && u.mode === 'parked')
  const ids = aircraft().map((u) => u.id)
  for (const u of aircraft()) u.hp = 42
  let maxWork = 0,
    minGap = Infinity
  for (let j = 0; j < 12000; j++) {
    w.step(0.05)
    if (j === 450) w = reload(w)
    if (j % 5) continue
    const planes = aircraft()
    maxWork = Math.max(maxWork, planes.filter((u) => u.base === 0 && u.service?.stage === 'work').length)
    for (const u of planes)
      if (u.service?.type === 'hangar')
        for (const v of planes)
          if (u !== v && u.base === v.base)
            minGap = Math.min(minGap, dist(u, v) - taxiRadius(u) - taxiRadius(v))
    if (
      ids.every((id) => {
        const u = w.byId.get(id)
        return u?.hp === 100 && !u.service && !u.waitFor
      })
    )
      break
  }
  expect(aircraft().filter((u) => ids.includes(u.id)).length).toBe(ids.length)
  expect(minGap).toBeGreaterThanOrEqual(-0.0001)
  expect(maxWork).toBeGreaterThan(2)
  expect(
    aircraft()
      .filter((u) => u.hp < 100 || u.service || u.waitFor || dist(u, layout[u.base].stands[u.slot]) > 0.01)
      .map((u) => u.name),
  ).toEqual([])
  console.log({ count: ids.length, maxWork, minGap, seconds: w.s.t })
  w.validate()
})

test('opposing north wing repairs in a loaded save back out, re-enter and return', async ({ page }, info) => {
  let w = make()
  const ids = []
  for (const [slot, x, door] of [
    [81, -14, 6],
    [82, -10, 5],
  ]) {
    const u = w.s.units.find((u) => u.base === 0 && u.kind === 'air' && u.slot === slot)
    const bay = w.s.sites.find((p) => p.base === 0 && p.id === 'b0-' + door)
    ids.push(u.id)
    Object.assign(u, {
      hp: 35,
      x,
      z: -231,
      h: x === -14 ? 0 : Math.PI,
      waitFor: 'hangar',
      requestAt: 0,
      service: { type: 'hangar', stage: 'approach', start: 35, bay: bay.id, route: [[bay.x, -231, 0, 4.5]] },
    })
  }
  w = reload(w)
  const pair = ids.map((id) => w.byId.get(id))
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  const seen = new Set()
  for (let j = 0; j < 4400; j++) {
    w.step(0.05)
    const stage = pair[0].service?.stage
    if (!['yield', 'work', 'home'].includes(stage) || seen.has(stage)) continue
    seen.add(stage)
    await page.evaluate(
      ({ s, id }) => {
        const a = window.sandboxTest
        Object.assign(a.state(), s)
        a.command('focus', 'u' + id)
        a.camera(90, 58, 325)
        for (let i = 0; i < 18; i++) a.simulate(0)
      },
      { s: w.s, id: ids[0] },
    )
    await page.waitForTimeout(350)
    await page.screenshot({ path: info.outputPath(stage + '.png') })
  }
  expect([...seen]).toEqual(['yield', 'work', 'home'])
  for (const u of pair) {
    expect(u.hp).toBe(100)
    expect(u.service).toBeUndefined()
    expect(dist(u, layout[0].stands[u.slot])).toBeLessThan(0.01)
  }
  expect(errors).toEqual([])
})
