import { test, expect } from '@playwright/test'
import { Region, fields } from '../src/sim/region.js'
import { dist } from '../src/sim/map.js'

const create = () => new Region({ autoSupply: false, autoFlight: false, pressure: 0 }, null, 123)
test('large split flights retain their leaders through the bend and converge on Songling', async ({
  page,
}, info) => {
  test.setTimeout(120000)
  const w = create()
  w.raid('air', { air: 120, side: 'south', formation: 'split', objective: 'base' }, 0)
  const team = w.s.units.filter((u) => u.enemy && u.role !== 'e3')
  const lead = new Map(),
    previous = new Map(),
    close = new Set()
  let minAdvance = Infinity,
    changes = 0
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  const capture = async (name, id, zoom) => {
    await page.evaluate(
      ({ s, id, zoom }) => {
        const a = window.sandboxTest
        Object.assign(a.state(), s)
        a.command('focus', 'u' + id)
        a.camera(90, 82, zoom)
        for (let k = 0; k < 18; k++) a.simulate(0)
      },
      { s: w.s, id, zoom },
    )
    await page.waitForTimeout(300)
    await page.screenshot({ path: info.outputPath(name + '.png') })
  }
  for (let i = 0; i < 4400; i++) {
    w.step(0.1)
    if (i % 10) continue
    for (const u of team) {
      if (u.mode !== 'flight' || u.dead || u.leaving) continue
      const d = dist(u, fields[0])
      if (d < 160) close.add(u.id)
      if (d > 1600 && u.guide && !u.skirmished) {
        if (lead.has(u.id) && lead.get(u.id) !== u.guide) changes++
        lead.set(u.id, u.guide)
        if (i % 150 === 0) {
          const prev = previous.get(u.id)
          if (prev && prev.i === i - 150) minAdvance = Math.min(minAdvance, prev.d - d)
          previous.set(u.id, { i, d })
        }
      }
    }
    if (i === 1950) await capture('bend', team[91].id, 4)
    if (i === 3180) await capture('approach', team[0].id, 3)
    if (i === 3550) await capture('arrival', team.find((u) => !u.dead && close.has(u.id))?.id ?? team[0].id, 3)
  }
  console.log({ changes, minAdvance, arrivals: close.size })
  expect(lead.size).toBeGreaterThan(100)
  expect(changes).toBe(0)
  expect(minAdvance).toBeGreaterThan(100)
  expect(close.size).toBeGreaterThan(100)
})
test('a high rank leader cannot orbit a translated waypoint after losses', () => {
  const w = create()
  w.raid('air', { air: 120, side: 'south', formation: 'split', objective: 'base' }, 0)
  const r = w.s.raids[0]
  r.origin = { x: 0, z: 12600 }
  const group = w.s.units.filter((u) => u.enemy)
  for (const u of group) {
    if (u.rank < 70) u.dead = true
    else Object.assign(u, { mode: 'flight', x: 0, z: 7800, h: -Math.PI / 2 })
  }
  const lead = group[70]
  for (let i = 0; i < 600; i++) {
    w.s.t += 0.1
    if (i % 10 === 0) w.evaluate(r, [])
    w.enemy(lead, 0.1)
  }
  expect(lead.joined).toBe(true)
  expect(lead.z).toBeLessThan(6100)
})
