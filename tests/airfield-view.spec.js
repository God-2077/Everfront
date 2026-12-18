import { test, expect } from '@playwright/test'

test('3D contact, four propellers, cockpit controls and visible independent drops', async ({
  page,
}, testInfo) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto('/?gl=webgl2&warm=0&test=manual')
  await page.waitForSelector('.actions')
  // Wait for the actual GPU frame, independently of the HUD and CPU tick.
  async function capture(name) {
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => sandboxTest.simulate(0))
      await page.waitForTimeout(160)
    }
    await page.screenshot({ path: testInfo.outputPath(name + '.png') })
  }
  const latch = await page.evaluate(() => {
    const a = window.sandboxTest,
      s = a.state()
    Object.assign(s.settings, { autoSupply: false, autoFlight: true, pressure: 0 })
    a.command('option', 'labels', false)
    const u = s.units[0],
      t = s.units.find((v) => v.role === 'kc46')
    Object.assign(u, { fuel: 39, x: 460, z: -120, h: 1.5 })
    a.simulate(38)
    for (let i = 0; i < 36 && !u.docked; i++) a.simulate(1)
    a.command('focus', 'u' + u.id)
    a.camera((t.h * 180) / Math.PI + 90, 16, 475)
    for (let j = 0; j < 10; j++) a.simulate(0)
    const before = u.fuel
    let distance = 0,
      tilt = 0
    for (let j = 0; j < 8; j++) {
      a.simulate(0.25)
      const { port, forward } = a.meshPose(u.id)
      const { tip, forward: axis } = a.meshPose(t.id)
      distance = Math.max(distance, Math.hypot(...port.map((v, i) => v - tip[i])))
      tilt = Math.max(tilt, Math.hypot(...axis.map((v, i) => v - forward[i])))
    }
    return { distance, tilt, flow: u.fuel - before, docked: u.docked }
  })
  expect(latch.docked).toBe(true)
  expect(latch.flow).toBeGreaterThan(11)
  expect(latch.distance).toBeLessThan(0.01)
  expect(latch.tilt).toBeLessThan(0.002)
  await capture('connected')
  const retract = await page.evaluate(() => {
    const a = sandboxTest,
      s = a.state(),
      t = s.units.find((v) => v.receiver)
    if (!t) return []
    const extension = [t.boom]
    a.command('recover')
    for (let j = 0; j < 6; j++) {
      a.simulate(0.5)
      extension.push(t.boom)
    }
    return extension
  })
  expect(retract[0]).toBe(1)
  expect(retract[1]).toBeLessThan(1)
  expect(retract[4]).toBeGreaterThan(0)
  expect(retract.at(-1)).toBe(0)
  const props = await page.evaluate(() => {
    const a = window.sandboxTest,
      s = a.state()
    const u = s.units.find((v) => v.name === 'BEAR 10')
    Object.assign(u, {
      mode: 'flight',
      x: 20,
      z: 20,
      y: 24,
      h: 0,
      zone: 0,
      v: 18,
      since: s.t,
      duration: 500,
      tour: [0, 1, 2, 3],
      leg: 0,
    })
    a.command('focus', 'u' + u.id)
    a.camera(47, 18, 475)
    for (let j = 0; j < 10; j++) a.simulate(0)
    const before = a.meshPose(u.id).props
    a.simulate(0.1)
    return a.meshPose(u.id).props.map((v, i) => v - before[i])
  })
  expect(props).toHaveLength(4)
  expect(props.every((angle) => angle > 0)).toBeTruthy()
  await capture('bear')
  await page.mouse.move(600, 410)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(680, 450, { steps: 6 })
  await page.mouse.up({ button: 'right' })
  const camera = await page.evaluate(() => sandboxTest.camera())
  expect(camera.el).toBeLessThan(18)
  expect(camera.az).toBeGreaterThan(47)
  const clip = await page.evaluate(() => {
    const a = window.sandboxTest,
      s = a.state()
    s.settings.autoFlight = false
    a.command('raid', 'air', { air: 1, mix: { bomber: 1 }, objective: 'base' })
    const u = s.units.find((v) => v.enemy)
    const tower = s.sites.find((p) => p.name === '指挥塔')
    Object.assign(u, {
      mode: 'flight',
      x: tower.x - 46,
      z: tower.z,
      y: 16,
      h: 0,
      v: 16,
      dropTarget: tower.id,
    })
    for (const p of [...s.sites, ...s.units]) if (!p.enemy) p.cool = s.t + 50
    a.command('focus', 'u' + u.id)
    a.camera(90, 10, 222)
    for (let j = 0; j < 10; j++) a.simulate(0)
    a.simulate(2)
    return { count: a.meshPose(u.id).bombs, ammo: u.bombs, ys: s.bombs.map((b) => b.y) }
  })
  expect(clip.count).toBe(4)
  expect(clip.ammo).toBe(12)
  expect(clip.ys).toEqual(clip.ys.slice().sort((a, b) => a - b))
  await capture('gravity')
  await page.evaluate(() => {
    const a = window.sandboxTest
    const u = a.state().units.find((v) => v.role === 'fueler')
    a.command('focus', 'u' + u.id)
    a.command('mode', 'ground')
    a.simulate(0)
  })
  await expect(page.locator('.orderGrid')).toBeVisible()
  await expect(page.locator('.orderGrid')).not.toContainText('追击')
  await expect(page.locator('.orderGrid')).not.toContainText('拦截')
  expect(errors).toEqual([])
})
