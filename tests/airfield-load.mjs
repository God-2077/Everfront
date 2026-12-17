// Optional larger scenarios, separate from the short Playwright regressions.
import assert from 'node:assert/strict'
import { Region } from '../src/sim/region.js'
import { obstacles } from '../src/sim/streets.js'
import { dist } from '../src/sim/map.js'

function runwayCycle() {
  const world = new Region({ pressure: 0, autoSupply: false, autoFlight: false })
  const departed = new Set()
  world.mass(true)
  for (let i = 0; i < 725 * 20; i++) {
    if (i === 185 * 20) world.mass(false)
    world.step(0.05)
    if (i % 4) continue
    const low = world.s.units.filter((u) => u.y < 1 && !u.dead)
    for (const u of low) {
      if (u.kind !== 'air' || u.mode === 'parked' || u.mode === 'queued') continue
      departed.add(u.id)
      for (const wall of obstacles[u.base]) {
        if (wall.pad) continue
        if (Math.abs(u.x - wall.x) < wall.a && Math.abs(u.z - wall.z) < wall.b)
          assert.fail(`${u.name} entered ${wall.name || 'scenery'} during ${u.mode} at ${world.s.t}`)
      }
      for (const v of low)
        if (u !== v && dist(u, v) < 2.5)
          assert.fail(`${u.name} crowded ${v.name} during ${u.mode} at ${world.s.t}`)
    }
  }
  assert.ok(departed.size > 50)
  assert.ok(world.s.units.every((u) => u.kind !== 'air' || u.mode === 'parked'))
  assert.equal(world.s.casualties.air, 0)
  console.log('Runway cycle', world.validate(), { movingAircraft: departed.size })
}

function massEntry() {
  const world = new Region({ autoSupply: true, autoFlight: true, pressure: 0 })
  for (const [i, side] of ['north', 'east', 'south'].entries()) {
    world.raid(
      'mixed',
      {
        ground: 120,
        air: 120,
        mix: { f16: 80, bomber: 40, guard: 40, shield: 40, flak: 40 },
        side,
        formation: 'split',
        objective: 'base',
      },
      i,
    )
  }
  for (let i = 0; i < 90 * 20; i++) world.step(0.05)
  for (const kind of ['air', 'ground']) {
    const actors = world.s.units.filter((u) => u.enemy && u.kind === kind && !u.dead && u.mode !== 'waiting')
    assert.equal(actors.length, 360)
  }
  assert.equal(world.s.collisions || 0, 0)
  console.log('Mass entry', world.validate())
}

runwayCycle()
massEntry()
