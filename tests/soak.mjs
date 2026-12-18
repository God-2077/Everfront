// Seeded CPU-only soak. Browser rendering is covered separately in sandbox.spec.js.
import assert from 'node:assert/strict'
import { Region } from '../src/sim/region.js'
const sim = new Region(
  { pressure: 3, autoSupply: true, autoFlight: true },
  null,
  Number(process.argv[2]) || 3371,
)
const s = sim.s
// Begin with one incident in progress. Otherwise random waves can all
// end far outside a field, leaving ground repair and resupply unexercised.
sim.raid('ground', { ground: 9, objective: 'column' }, 1)
const anchor = sim.assigned(1, 'ground')[2]
for (const [j, u] of s.units.filter((u) => u.enemy).entries()) {
  Object.assign(u, {
    x: anchor.x - 25 - (j % 3) * 5,
    z: anchor.z + Math.floor(j / 3) * 3,
    mode: 'raid',
    crossCountry: true,
  })
}
const goals = s.bases.map((b) => ({ ...b.goal }))
let peak = 0,
  peakFlying = 0
const start = performance.now()
for (let i = 0; i < 20 * 5400; i++) {
  if (i === 20 * 3600) s.settings.pressure = 0
  sim.step(0.05)
  if (i % 200 === 0) {
    const { active } = sim.validate()
    peak = Math.max(peak, active)
    peakFlying = Math.max(peakFlying, s.units.filter((u) => u.mode === 'flight').length)
    // Preserve the previous bound for the original roster. The dedicated
    // logistics fleet has its own allocation and cannot grow unbounded.
    const staff = s.units.filter((u) => u.staff && !u.dead)
    assert.ok(staff.length <= 27)
    assert.ok(active - staff.length < 340)
    assert.equal(new Set(staff.map((u) => u.base + '/' + u.slot)).size, staff.length)
    assert.ok(s.events.length <= 90)
    assert.deepEqual(
      s.bases.map((b) => b.goal),
      goals,
    )
    sim.effects.length = 0
  }
}
assert.deepEqual(s.raids, [])
assert.deepEqual(s.orders, [])
assert.ok(s.health.every((h) => h === 2))
assert.ok(s.sites.every((p) => p.hp === 100))
assert.ok(s.casualties.ground > 0 && s.arrived.ground > 0 && s.arrived.air > 0)
assert.equal(s.clips.length + s.pulses.length, 0)
console.log({
  simulatedSeconds: Math.round(s.t),
  peak,
  peakFlying,
  losses: s.casualties,
  delivered: s.arrived,
  transitLoss: s.transitLoss,
  wallSeconds: Math.round((performance.now() - start) / 1000),
})
