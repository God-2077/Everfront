import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { compileContent } from '../src/content/compile.js'
import { Region, compatibleSave, fields, sections, layout } from '../src/sim/region.js'

const read = (path) =>
  JSON.parse(readFileSync(new URL('../public/data/' + path + '.json', import.meta.url), 'utf8'))
const assets = read('assets')
const settings = { autoFlight: false, autoSupply: false, pressure: 0 }
const button = (page, name) => page.getByRole('button', { name, exact: typeof name === 'string' })
const menu = '/?gl=webgl2&warm=0'

test('original deployment, legacy slots and type identities survive migration', () => {
  const w = new Region(settings)
  expect(fields).toHaveLength(5)
  expect(layout.flatMap((l) => l.strips)).toHaveLength(10)
  expect(layout.flatMap((l) => l.stands)).toHaveLength(163)
  expect(sections).toHaveLength(148)
  expect(w.s.sites).toHaveLength(117)
  expect(w.s.units.filter((u) => u.kind === 'air')).toHaveLength(116)
  expect(w.s.units.filter((u) => u.staff)).toHaveLength(27)
  expect(w.s.units.filter((u) => u.mode === 'flight')).toHaveLength(10)
  const saved = structuredClone(w.s)
  delete saved.mapId
  delete saved.mapRevision
  delete saved.initialStrength
  for (const site of saved.sites) delete site.type
  saved.sites[0].hp = 51
  saved.units[0].fuel = 61
  const restored = new Region(settings, saved)
  restored.validate()
  expect(restored.s.mapId).toBe('songling')
  expect(restored.s.sites[0]).toMatchObject({ id: 'b0-0', type: 'hangar', hp: 51 })
  expect(restored.s.units[0].fuel).toBe(61)
  expect(compatibleSave({ ...saved, mapId: 'triangle' })).toBe(false)
  expect(compatibleSave({ ...saved, mapRevision: 2 })).toBe(false)
  expect(assets.types.engineer.model).toBe(assets.types.maint.model)
  expect(assets.types.engineer.capabilities).not.toEqual(assets.types.maint.capabilities)
})

test('built-in previews follow their maps and each field has a reachable external entry', () => {
  for (const entry of read('maps/index').maps) {
    const map = read('maps/' + entry.id)
    const { fields, links, id, revision } = compileContent(map, read('scenarios/' + entry.id), assets)
    expect([id, revision]).toEqual([entry.id, entry.revision])
    expect(entry.preview.bounds).toEqual(map.bounds)
    expect(fields.map((f) => ({ id: f.id, name: f.name, at: [f.x, f.z] }))).toEqual(entry.preview.fields)
    for (const [i, f] of fields.entries()) expect(links[f.access]).toMatchObject({ a: i, b: f.entry })
    expect(entry.preview.roads).toEqual(
      map.roads.filter((r) => r.to !== 'outside').map((r) => [r.from, ...r.via, r.to]),
    )
  }
})

test('triangle has a smaller footprint and three distinct airfield plans', () => {
  const first = read('maps/songling')
  const second = read('maps/triangle')
  expect(second.bounds.every((length, i) => length < first.bounds[i])).toBe(true)
  const plans = second.fields.map((f) => second.layouts[f.layout])
  expect(plans.map((l) => l.strips.length)).toEqual([3, 1, 2])
  for (const key of ['strips', 'stands', 'sites', 'pads']) {
    const all = [...Object.values(first.layouts), ...plans].map((l) =>
      JSON.stringify(l[key].map((p) => [p.x, p.z])),
    )
    expect(new Set(all).size).toBe(all.length)
  }
  for (const plan of plans) {
    for (const r of plan.strips) {
      const hasHangar = plan.sites.some(
        (site) => site.type === 'hangar' && Math.abs(site.z - r.lane + 22) < 3,
      )
      expect(hasHangar).toBeTruthy()
      // Check every reserve space, including those unoccupied at the start.
      const link = r.connector ?? plan.apron.link
      const gap = Math.max(...Object.values(assets.types).map((a) => a.taxiRadius ?? 0)) + 1.15
      for (const p of [...plan.pads, ...plan.bays]) {
        const laneX = Math.max(r.x - r.w, Math.min(link, p.x))
        const linkZ = Math.max(Math.min(r.lane, plan.apron.z), Math.min(Math.max(r.lane, plan.apron.z), p.z))
        expect(Math.hypot(p.x - laneX, p.z - r.lane)).toBeGreaterThan(gap)
        expect(Math.hypot(p.x - link, p.z - linkZ)).toBeGreaterThan(gap)
      }
    }
  }
})

test('one airport, reordered buildings and invalid references', () => {
  const map = read('maps/triangle'),
    start = read('scenarios/triangle')
  map.fields = map.fields.slice(0, 1)
  map.roads = map.roads.filter((r) => r.from === map.primary && r.to === 'outside')
  start.bases.length = 1
  const site = map.layouts.river.sites.reverse().find((p) => p.type === 'shelter')
  Object.assign(site, { name: '试验机堡', x: -48 })
  const compile = () => compileContent(map, start, assets)
  expect(compile().fields).toHaveLength(1)
  expect(compile().layout[0].sites.find((s) => s.name === site.name)).toMatchObject({
    id: 'b0-' + site.id,
    x: map.fields[0].at[0] - 48,
  })
  start.bases[0].units.push(start.bases[0].units[0])
  expect(compile).toThrow(/停放位置/)
  start.bases[0].units.pop()
  map.roads = []
  expect(compile).toThrow(/连接道路/)
  site.type = 'nonexistent'
  expect(compile).toThrow(/设施类型/)
})

test('graphics settings retain the full menu header and side margins', async ({ page }) => {
  await page.goto(menu)
  await button(page, '设置').click()
  const title = page.getByRole('heading', { name: '画面设置' })
  await expect(title).toBeVisible()
  for (const [width, height] of [[1700, 935], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const header = await page.locator('header').boundingBox()
    const panel = await title.boundingBox()
    expect(header.x).toBeGreaterThan(0)
    expect(width - header.x - header.width).toBeCloseTo(header.x, 0)
    expect(panel.x).toBeCloseTo(header.x, 0)
    expect(panel.width).toBeLessThanOrEqual(header.width)
  }
})

test('menu does not start simulation, failed restart protects both saves, retry loads the selected map', async ({
  page,
}) => {
  const original = JSON.stringify(new Region(settings).s)
  const requests = []
  page.on('request', (r) => requests.push(r.url()))
  await page.goto(menu)
  await page.evaluate((value) => {
    localStorage.setItem('everfront.region.3', value)
    localStorage.setItem('everfront.map.triangle', '{"t":500}')
  }, original)
  await button(page, '设置').click()
  await page.getByLabel('渲染精度').selectOption('low')
  await page.keyboard.press('Escape')
  await button(page, '开始游戏').click()
  await button(page, /三角战区/).click()
  expect(requests.some((url) => /virtual:airfield|region\.js|triangle\.json/.test(url))).toBeFalsy()
  await button(page, '重新开始').click()
  await button(page, '取消').click()
  await page.route('**/data/maps/triangle.json', (route) => route.fulfill({ status: 404 }), { times: 1 })
  await button(page, '重新开始').click()
  await button(page, '确认重新开始').click()
  await expect(page.getByRole('alert')).toContainText('404')
  const key = 'everfront.map.triangle'
  const readSave = () => page.evaluate((key) => localStorage.getItem(key), key)
  expect(await readSave()).toBe('{"t":500}')
  await button(page, '重新开始').click()
  await button(page, '确认重新开始').click()
  await page.waitForSelector('.actions')
  await expect(page.locator('.identity')).toContainText('河湾')
  await button(page, '沙盘设置').click()
  await button(page, '返回主菜单').click()
  await page.waitForSelector('.launch-title')
  const saved = JSON.parse(await readSave())
  expect(saved.mapId).toBe('triangle')
  expect(saved.bases).toHaveLength(3)
  expect(saved.settings.quality).toBe('low')
  expect(await page.evaluate(() => localStorage.getItem('everfront.region.3'))).toBe(original)
  await button(page, '开始游戏').click()
  await button(page, /松岭战区/).click()
  await button(page, '继续游戏').click()
  await page.waitForSelector('.actions')
  await expect(page.locator('.identity')).toContainText('松岭')
  expect(JSON.parse(await readSave())).toEqual(saved)
})

test('triangle recovers a convoy across reload and supports every airport', async ({ page }) => {
  await page.goto(menu + '&test=manual&map=triangle')
  await page.waitForSelector('.actions')
  await page.evaluate(() => {
    const a = window.sandboxTest
    Object.assign(a.state().settings, { autoFlight: false, autoSupply: false, pressure: 0 })
    for (const i of [0, 1, 2]) a.command('base', i)
    a.command('transfer', 'ground', { from: 0, count: 1, via: 'road' })
    for (let i = 0; i < 10; i++) {
      a.simulate(5)
      const s = a.state()
      if (s.units.some((u) => u.order === s.orders[0]?.id && u.mode === 'road')) break
    }
    a.command('option', 'pressure', 0)
  })
  const state = () => page.evaluate(() => window.sandboxTest.state())
  const before = await state()
  expect(before.bases).toHaveLength(3)
  expect(before.mapId).toBe('triangle')
  expect(before.orders).toHaveLength(1)
  const member = before.units.find((u) => u.order === before.orders[0].id)
  expect(before.orders[0]).toMatchObject({ from: 0, base: 2 })
  expect(member).toMatchObject({ mode: 'road', base: 2 })
  await page.reload()
  await page.waitForSelector('.actions')
  expect((await state()).units.find((u) => u.id === member.id)).toMatchObject({
    x: member.x,
    z: member.z,
    order: member.order,
  })
  await page.evaluate(() => {
    const a = window.sandboxTest
    for (let i = 0; i < 14 && a.state().orders.length; i++) a.simulate(100)
    a.validate()
  })
  const delivered = await state()
  expect(delivered.orders).toHaveLength(0)
  expect(delivered.units.find((u) => u.id === member.id).base).toBe(2)
})

test('single airport with moved and renamed shelter renders, repairs and receives outside help', async ({
  page,
}) => {
  const map = read('maps/triangle')
  const start = read('scenarios/triangle')
  map.fields.length = 1
  start.bases.length = 1
  map.roads = map.roads.filter((r) => r.from === map.primary && r.to === 'outside')
  const site = map.layouts.river.sites.find((p) => p.name === '机堡 1')
  site.name = '西侧机堡'
  site.x -= 1
  map.layouts.river.sites.reverse()
  await page.route('**/data/maps/triangle.json', (route) => route.fulfill({ json: map }))
  await page.route('**/data/scenarios/triangle.json', (route) => route.fulfill({ json: start }))
  await page.goto(menu + '&test=manual&map=triangle')
  await page.waitForSelector('.actions')
  const result = await page.evaluate(() => {
    const a = window.sandboxTest
    const s = a.state()
    const site = s.sites.find((p) => p.name === '西侧机堡')
    const geometry = a.structure(site.id)
    Object.assign(s.settings, { autoSupply: false, autoFlight: false, pressure: 0 })
    site.hp = 20
    a.command('order', 'air', 1)
    // The first frame creates the rubble. Subsequent frames animate the damage.
    for (let i = 0; i < 20; i++) a.simulate(0.1)
    const damaged = a.structure(site.id)
    a.simulate(380)
    a.validate()
    return { bases: s.bases.length, geometry, damaged, hp: site.hp, arrived: s.arrived.air }
  })
  expect(result.bases).toBe(1)
  expect(result.geometry.position).toEqual([site.x + map.fields[0].at[0], site.z + map.fields[0].at[1]])
  expect(result.geometry.obstacle).toEqual(result.geometry.position)
  expect(result.damaged.ruin).toBeGreaterThan(0)
  expect(result.hp).toBe(100)
  expect(result.arrived).toBe(1)
})

test('a secondary airport can divert to its own second runway and taxi back', async ({ page }) => {
  await page.goto(menu + '&test=manual&map=triangle')
  await page.waitForSelector('.actions')
  const result = await page.evaluate(() => {
    const a = window.sandboxTest
    const s = a.state()
    Object.assign(s.settings, { autoSupply: false, autoFlight: false, pressure: 0 })
    const runway = s.sites.find((p) => p.base === 2 && p.kind === 'strip' && p.strip === 0)
    runway.hp = 0
    const u = s.units.find((u) => u.base === 2 && u.kind === 'air' && !u.heli && u.mode === 'parked')
    const stand = [u.x, u.z]
    Object.assign(u, { mode: 'home', x: runway.x - 180, z: runway.z, y: 12 })
    a.simulate(2)
    const assigned = [u.mode, u.strip]
    a.simulate(170)
    a.validate()
    return { stand, assigned, position: [u.x, u.z], mode: u.mode }
  })
  expect(result.assigned).toEqual(['approach', 1])
  expect(result.mode).toBe('parked')
  expect(result.position).toEqual(result.stand)
})
