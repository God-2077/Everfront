import { test, expect } from '@playwright/test'
const url = '/?gl=webgl2&test=manual&warm=0'
test('incompatible saves stay untouched until explicit dismissal or deletion', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.seeded) {
      sessionStorage.seeded = 1
      localStorage.setItem('everfront.region.3', '{"version":4}')
    }
  })
  await page.goto(url)
  const dialog = page.getByRole('dialog', { name: '存档版本不兼容' })
  await expect(dialog).toBeVisible()
  await dialog.getByText('保留旧档，临时游玩').click()
  expect(
    await page.evaluate(() => {
      sandboxTest.simulate(10)
      return localStorage.getItem('everfront.region.3')
    }),
  ).toBe('{"version":4}')
  await page.reload()
  await dialog.getByText('删除旧档并重新开始').click()
  await expect(dialog).toHaveCount(0)
  await page.waitForSelector('.actions')
  expect(
    await page.evaluate(() => {
      sandboxTest.simulate(10)
      sandboxTest.command('option', 'pressure', 0)
      return JSON.parse(localStorage.getItem('everfront.region.3'))?.version
    }),
  ).toBe(5)
})
test('storm camera crosses projection transition and a damaged facility recovers gradually', async ({
  page,
}, info) => {
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await page.goto(url)
  await page.waitForSelector('.actions')
  await page.evaluate(() => {
    const a = sandboxTest,
      s = a.state()
    Object.assign(s.settings, { autoSupply: false, autoFlight: false, pressure: 0 })
    a.command('option', 'weather', 'storm')
    a.command('focus', 'u40')
    a.simulate(6)
  })
  for (const angle of [32, 23.1, 22.9, 22, 18, 6, -12]) {
    const { near, far, depth, fog } = await page.evaluate((el) => {
      const a = sandboxTest
      a.camera(90, el, 90)
      for (let j = 0; j < 18; j++) a.simulate(0)
      return a.lens()
    }, angle)
    expect(depth).toBeGreaterThan(near)
    expect(depth).toBeLessThan(Math.min(far, fog[1]))
    if ([22, 6, -12].includes(angle))
      await page.screenshot({ path: info.outputPath('storm' + angle + '.png') })
  }
  const change = async (hp) =>
    page.evaluate((hp) => {
      const a = sandboxTest,
        p = a.state().sites.find((p) => p.name === '东区油库')
      a.command('focus', p.id)
      a.camera(38, 24, 125)
      p.hp = hp
      for (let i = 0; i < 20; i++) a.simulate(0.1)
      return a.structure(p.id)
    }, hp)
  const ruin = await change(0)
  expect(ruin.visible).toBe(false)
  await page.screenshot({ path: info.outputPath('depot.png') })
  const partial = await change(46)
  expect(partial.height).toBeGreaterThan(ruin.height)
  expect(partial.height).toBeLessThan(1)
  expect((await change(100)).height).toBe(1)
  expect(errors).toEqual([])
})
