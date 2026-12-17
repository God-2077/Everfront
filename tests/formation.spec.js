import { test, expect } from '@playwright/test'
import { Region, fields, X, Z } from '../src/sim/region.js'
import { beginBurst, updatePulses } from '../src/sim/pulses.js'
import { sceneMarker } from '../src/sim/formations.js'
import { dist, roads, sections, nodes, groundPace } from '../src/sim/map.js'

function sandbox(auto = false) {
  return new Region({ pressure: 0, autoFlight: auto, autoSupply: false })
}
function advance(w, n) {
  for (let i = 0; i < n * 20; i++) w.step(0.05)
  w.validate()
}
test('actual contact causes a fall, projection overlap at different heights is safe', () => {
  for (const delta of [0, 8]) {
    const w = sandbox()
    const [a, b] = w.s.units
    Object.assign(b, { x: a.x, z: a.z, y: a.y + delta })
    w.step(0.05)
    if (delta === 0) {
      expect([a.mode, b.mode]).toEqual(['fall', 'fall'])
      expect(w.s.collisions).toBe(1)
      expect(w.s.casualties.air).toBe(2)
      advance(w, 5)
      expect([a.mode, b.mode]).toEqual(['wreck', 'wreck'])
    } else {
      expect(w.s.casualties.air).toBe(0)
    }
  }
})
test('a high speed crossing is detected between two simulation samples', () => {
  const w = sandbox()
  const [a, b] = w.s.units
  Object.assign(a, { x: -2, z: 20, h: 0, v: 115, y: 15, wing: 810 })
  Object.assign(b, { x: 2, z: 20, h: Math.PI, v: 115, y: 15, wing: 811 })
  w.step(0.05)
  expect(w.s.collisions).toBe(1)
  expect(w.s.casualties.air).toBe(2)
})
test('every outer base flies a tour outside the former map with spaced wingmen', () => {
  const w = sandbox()
  const pilots = fields.slice(1).map((_, i) => w.assigned(i + 1, 'air').slice(0, 2))
  const outside = new Set()
  let min = Infinity
  for (let tick = 0; tick < 20 * 230; tick++) {
    w.step(0.05)
    for (const [a, b] of pilots) {
      if (Math.abs(a.x) > 12000 || Math.abs(a.z) > 8400) outside.add(a.base)
      if (a.mode === 'flight' && b.mode === 'flight') min = Math.min(min, dist(a, b))
    }
  }
  expect(outside.size).toBe(4)
  expect(min).toBeGreaterThan(2.5)
  expect(w.s.casualties.air).toBe(0)
  expect(sections.length).toBe(148)
  expect(roads.slice(8).every((r) => Math.abs(r.pts.at(-1).x) === X || Math.abs(r.pts.at(-1).z) === Z)).toBe(
    true,
  )
  w.validate()
})
test('the first takeoff waits for its partner and stops intercepting after losing it', () => {
  const w = sandbox(true)
  w.raid('air', { air: 2, objective: 'base' }, 0)
  const r = w.s.raids[0]
  r.report = true
  const [a, b] = w.assigned(0, 'air')
  Object.assign(b, { x: 107, z: 50 })
  for (const u of w.s.units) if (!u.enemy && u.kind === 'air' && u !== a && u !== b) u.readyAt = 9999
  for (const other of w.s.units.filter((u) => u.kind === 'air' && !u.enemy && u.base !== 0)) other.back = true
  advance(w, 1)
  expect(a.assignment).toBe(r.id)
  expect(a.contact).toBe(0)
  expect(a.task).toBe('双机会合')
  for (let j = 0; j < 1500 && !a.contact; j++) w.step(0.05)
  expect(a.contact).toBe(r.id)
  expect(b.contact).toBe(r.id)
  expect(a.wing).toBe(b.wing)
  expect(dist(a, b)).toBeLessThan(50)
  w.loss(b)
  expect(a.contact).toBe(0)
  expect(a.assignment).toBe(0)
  advance(w, 2)
  expect(a.contact).toBe(0)
})
// Start a flight over the home area with several old patrol IDs.
function wingScene(n, visitors) {
  const w = sandbox(true)
  const pilots = w
    .assigned(0, 'air')
    .filter((u) => u.fast)
    .slice(0, n)
  for (const [i, u] of pilots.entries()) {
    Object.assign(u, {
      mode: 'flight',
      cover: 0,
      wing: 20200 + Math.floor(i / 2),
      rank: i % 2,
      x: (i % 6) * 12 - 30,
      z: Math.floor(i / 6) * 12,
      y: 15 + (i % 4),
      h: 0,
      v: 17,
    })
  }
  w.raid('air', { air: visitors, objective: 'base' }, 0)
  const r = w.s.raids[0]
  for (const [j, actor] of w.s.units.filter((u) => u.enemy).entries())
    Object.assign(actor, { mode: 'flight', x: 2450 + j * 10, z: j * 7, h: Math.PI, v: 47 })
  r.report = true
  advance(w, 1)
  return w
}
test('five visitors get a larger response with separate pursuing and intercepting wings on withdrawal', () => {
  let w = wingScene(18, 5)
  const r = w.s.raids[0]
  const assigned = () => w.s.units.filter((u) => u.assignment === r.id && !u.dead)
  expect(assigned()).toHaveLength(10)
  expect(assigned().filter((u) => u.contact)).toHaveLength(10)
  const initial = assigned().map((u) => u.wing)
  w = new Region({}, JSON.parse(JSON.stringify(w.s)))
  expect(assigned().map((u) => u.wing)).toEqual(initial)
  w.s.raids[0].until = w.s.t
  advance(w, 1)
  expect(assigned()).toHaveLength(8)
  for (const role of ['chase', 'exit']) {
    const members = assigned().filter((u) => u.responseRole === role)
    expect(members).toHaveLength(4)
    expect(members.every((u) => u.contact === r.id)).toBeTruthy()
  }
  expect(new Set(assigned().map((u) => u.wing)).size).toBe(2)
})
test('a large raid merges local patrols and visiting cover up to 24 per wing, preserving home reserves', () => {
  const w = wingScene(30, 24)
  const team = [...w.responses.values()].find((group) => group.length === 24)
  expect(team).toBeTruthy()
  expect(team.filter((u) => u.contact)).toHaveLength(24)
  expect(new Set(team.map((u) => u.rank)).size).toBe(24)
  const survivors = team.slice(0, 3)
  for (const u of team.slice(3)) w.recall(u)
  expect(survivors.every((u) => u.contact)).toBeTruthy()
  w.loss(survivors[0])
  expect(survivors[1].contact).toBeTruthy()
  w.loss(survivors[1])
  expect(survivors[2].assignment).toBe(0)
  w.validate()
})
test('multiple bases can join the same passing group, including odd numbers', () => {
  const w = sandbox(true)
  const [a, b] = w.assigned(0, 'air')
  const [v] = w.assigned(1, 'air')
  Object.assign(v, { cover: 0, x: a.x - 15, z: a.z, y: a.y + 5 })
  w.raid('air', { air: 12, objective: 'base' }, 0)
  w.s.raids[0].report = true
  advance(w, 1)
  expect(v.wing).toBe(a.wing)
  expect(v.wing).toBe(b.wing)
  expect(v.contact).toBeTruthy()
  const party = w.responses.get(v.wing)
  expect(party.length).toBe(3)
  for (let j = 0; j < 130; j++) {
    advance(w, 1)
    for (const [i] of fields.entries()) {
      const roster = w.assigned(i, 'air').filter((u) => !u.heli && (u.fast || u.strike))
      const away = roster.filter((u) => !u.back && (u.assignment || (u.cover != null && u.cover !== i)))
      expect(away.length).toBeLessThanOrEqual(Math.floor(roster.length * 0.65))
    }
  }
})
test('separated participants keep fighting through dispatch and reload until explicitly recalled', () => {
  let w = wingScene(2, 5)
  const r = w.s.raids[0]
  const [a, b] = w.assigned(0, 'air')
  for (const u of w.s.units) u.cool = 1000
  const foe = w.s.units.find((u) => u.enemy)
  Object.assign(foe, { x: a.x + 25, z: a.z + 12 })
  w.step(0.05)
  expect(a.engaged).toBe(r.id)
  expect(b.engaged).toBe(r.id)
  const wing = a.wing
  b.z += 1250
  w = new Region({}, JSON.parse(JSON.stringify(w.s)))
  const left = w.byId.get(a.id),
    right = w.byId.get(b.id)
  for (let n = 0; n < 5; n++) {
    advance(w, 1)
    expect(dist(left, right)).toBeGreaterThan(155)
    for (const v of [left, right]) {
      expect(v.contact).toBe(r.id)
      expect(v.wing).toBe(wing)
      expect(v.task).not.toContain('会合')
    }
  }
  w.loss(right)
  advance(w, 1)
  expect(left.contact).toBe(r.id)
  w.recall(left)
  expect(left.assignment).toBe(0)
  expect(left.engaged).toBeUndefined()
  expect(left.back).toBeTruthy()
  w.validate()
})

// Tick just the sprite layer so the pose and the hitboxes stay under test control.
function clipScene(ground = false) {
  const w = sandbox()
  w.raid('air', { air: 1, objective: 'base' }, 0)
  const actor = w.s.units.find((u) => u.enemy)
  const target = ground ? w.assigned(0, 'ground')[0] : w.s.units[0]
  Object.assign(actor, { mode: 'flight', x: 0, z: 0, y: 14, h: 0, pitch: 0 })
  Object.assign(target, { x: 34, z: 0, y: ground ? 0 : 14 })
  w.reindex()
  beginBurst(w, actor, target)
  return { w, actor, target }
}
function tickClip(w, n) {
  for (let i = 0; i < n; i++) {
    w.s.t += 0.05
    updatePulses(w, 0.05)
  }
}
test('rear and side targets never emit a forward streak, facing must be sustained', () => {
  for (const h of [Math.PI, Math.PI / 2]) {
    const { w, actor, target } = clipScene()
    actor.h = h
    tickClip(w, 8)
    expect(w.s.pulses).toHaveLength(0)
    expect(target.hp).toBe(100)
    actor.h = 0
    tickClip(w, 1)
    expect(w.s.pulses).toHaveLength(0)
    tickClip(w, 2)
    expect(w.s.pulses).toHaveLength(2)
    for (const p of w.s.pulses) {
      expect(p.dx).toBeCloseTo(1)
      expect(p.dz).toBeCloseTo(0)
    }
    actor.h = Math.PI / 2
    tickClip(w, 1)
    expect(w.s.pulses).toHaveLength(2)
  }
})
test('a fast burst only scores on actual sprite overlap, including across save/load', () => {
  for (const ground of [false, true]) {
    const { w, target, actor } = clipScene(ground)
    tickClip(w, 5)
    expect(w.s.pulses.length).toBeGreaterThan(0)
    expect(target.hp).toBe(100)
    if (ground) expect(actor.pitch).toBeLessThan(0)
    const resumed = new Region({}, JSON.parse(JSON.stringify(w.s)))
    const moved = resumed.byId.get(target.id)
    moved.z += 12
    tickClip(resumed, 12)
    expect(moved.hp).toBe(100)
    expect(resumed.s.pulses).toHaveLength(0)
    tickClip(w, 15)
    expect(target.hp).toBeLessThan(100)
    expect(w.s.pulses).toHaveLength(0)
  }
})
test('a target crossing the path after a streak expires takes no damage', () => {
  const { w, actor, target } = clipScene()
  target.x = 7
  tickClip(w, 2)
  const [pulse] = w.s.pulses
  pulse.life = 0.01
  delete actor.burst
  target.x = 3
  tickClip(w, 1)
  expect(w.s.pulses).toHaveLength(0)
  expect(target.hp).toBe(100)
})
test('an animation pin follows the next travel leg and switches with a diversion or exit', () => {
  const w = wingScene(6, 5),
    r = w.s.raids[0]
  const lead = w.s.units.find((v) => v.enemy)
  const actor = { ...lead, x: 6250, z: 0 }
  const from = { x: 100, z: 1600 }
  const pin = sceneMarker(r, actor, from, 1, 'intercept')
  expect(pin.x).toBeGreaterThan(100)
  expect(pin.x).toBeLessThan(actor.x)
  expect(pin.z).toBe(0)
  r.target = 2
  const changed = sceneMarker(r, actor, from, 2, 'intercept')
  expect(changed.z).toBeLessThan(0)
  r.leave = true
  const exit = sceneMarker(r, actor, from, 3, 'exit')
  expect(dist(exit, nodes[r.entry])).toBeLessThan(dist(actor, nodes[r.entry]))
  expect(sceneMarker(r, actor, from, 3, 'chase')).toBe(actor)
})
test('a flight starting behind a moving column catches up on an intact road', () => {
  const w = sandbox(false)
  w.raid('ground', { ground: 3, objective: 'base' }, 0)
  advance(w, 60)
  const r = w.s.raids[0],
    column = w.s.units.find((u) => u.enemy)
  r.report = true
  const pilots = w
    .assigned(0, 'air')
    .filter((u) => u.strike && !u.heli)
    .slice(0, 2)
  for (const [k, u] of pilots.entries()) {
    Object.assign(u, {
      mode: 'flight',
      cover: 0,
      wing: 21001,
      rank: k,
      x: column.x + 12 * k,
      z: column.z + 390,
      y: 16,
      h: -Math.PI / 2,
      v: 20,
    })
  }
  w.s.settings.autoFlight = true
  let closest = Infinity
  for (let i = 0; i < 20; i++) {
    advance(w, 1)
    if (pilots.every((u) => u.contact === r.id))
      closest = Math.min(closest, ...pilots.map((u) => dist(u, column)))
  }
  expect(closest).toBeLessThan(48)
})
test('ground columns stay slower than nearby flights even while the surface changes', () => {
  const w = sandbox()
  const id = w.order(0, 'ground', 3)
  w.raid('ground', { ground: 3, objective: 'base' }, 0)
  const group = w.s.units.filter((u) => u.order === id || u.enemy)
  let top = 0
  for (let i = 0; i < 1200; i++) {
    if (i === 170) {
      w.damage(roads[8].sections.at(-1))
      w.damage(roads[8].sections.at(-1))
    }
    const prev = group.map((u) => ({ x: u.x, z: u.z }))
    w.step(0.05)
    group.forEach((u, k) => {
      top = Math.max(top, dist(u, prev[k]) / 0.05)
    })
  }
  expect(top).toBeCloseTo(groundPace.road)
  expect(top).toBeLessThan(15)
  w.validate()
})
