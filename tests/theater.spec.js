import { test, expect } from '@playwright/test'
import { Region, fields, X, Z, layout, profile } from '../src/sim/region.js'
import { cueMount, stepBeats, castArc, passTraffic } from '../src/sim/beats.js'
import { updatePulses, beginBurst } from '../src/sim/pulses.js'
import { assignWings } from '../src/sim/formations.js'
import { dist } from '../src/sim/map.js'
import { reportSource } from '../src/sim/theater.js'
const sim = (autoFlight = false) => new Region({ pressure: 0, autoFlight, autoSupply: false })
function run(w, n) {
  for (let j = 0; j < n * 20; j++) w.step(0.05)
  w.validate()
}

test('existing saves receive each new site once, retain their original slots and damaged runway', () => {
  const w = sim(),
    s = w.s
  s.sites = s.sites.filter((b) => !['radar', 'battery'].includes(b.kind))
  delete s.fleetRevision
  delete s.clips
  const original = s.sites.find((b) => b.kind === 'strip')
  original.hp = 31
  for (const u of s.units) if (u.role === 'flak') u.role = 'shield'
  const reload = (w) => new Region({}, JSON.parse(JSON.stringify(w.s)))
  const a = reload(reload(w))
  expect(a.s.sites.find((b) => b.id === original.id).hp).toBe(31)
  for (const i of fields.keys()) {
    expect(a.s.sites.filter((b) => b.base === i)).toHaveLength(layout[i].sites.length)
    expect(a.assigned(i, 'ground').some((u) => u.role === 'flak')).toBe(true)
  }
  a.validate()
})
test('reports have a source, disabled sites lose their effect and an airborne observer can take over', () => {
  const w = sim(),
    s = w.s
  const b = s.sites.find((v) => v.kind === 'radar')
  const a = { x: 2550, z: 0, mode: 'flight' }
  expect(reportSource(w, [a])).toContain('雷达站')
  w.damage(b)
  expect(reportSource(w, [a])).toBeNull()
  w.damage(b)
  a.x = 800
  expect(reportSource(w, [a])).toContain('巡逻队')
  const eye = s.units.find((u) => u.role === 'e3')
  a.x = 4900
  expect(reportSource(w, [a])).toBeNull()
  eye.mode = 'flight'
  expect(reportSource(w, [a])).toContain('预警机')
  for (const u of s.units) if (u.kind === 'air') u.mode = 'parked'
  a.x = 5
  expect(reportSource(w, [a])).toBe(w.assigned(0, 'ground')[0].name)
  a.mode = 'waiting'
  expect(reportSource(w, [a])).toBeNull()
  const active = sim(true)
  run(active, 65)
  expect(active.s.units.find((v) => v.role === 'e3').task).toContain('预警')
})
test('mixed speed types stay together on a combined inbound leg and form two visible groups when split', () => {
  for (const formation of ['one', 'split']) {
    const w = sim()
    w.raid('air', { air: 16, objective: 'base', side: 'west', formation }, 0)
    run(w, 80)
    const team = w.s.units.filter((u) => u.enemy && u.role !== 'e3' && !u.dead)
    expect(team).toHaveLength(15)
    const leads = team.filter((u) => !u.guide)
    expect(leads).toHaveLength(formation === 'split' ? 2 : 1)
    for (const u of team) if (u.guide) expect(dist(u, w.byId.get(u.guide))).toBeLessThan(80)
    if (formation === 'split') expect(dist(...leads)).toBeGreaterThan(500)
  }
})

test('a delayed defensive animation can still end with damage', () => {
  const w = sim()
  const [a, b] = w.s.units
  w.rand = () => 0.45
  for (const d of [32, 116]) {
    b.x = a.x + d
    castArc(w, a, b, 1)
    expect(w.s.clips.at(-1)).toMatchObject({ outcome: 'hit', response: d < 65 ? 'evade' : 'split' })
  }
})

test('four border choices, split groups and a passive observer', () => {
  for (const side of ['north', 'east', 'south', 'west']) {
    const w = sim()
    w.raid('mixed', { air: 9, ground: 3, formation: 'split', side, objective: 'base' }, 0)
    const units = w.s.units.filter((u) => u.enemy)
    expect(
      units.every((u) => ({ north: u.z === -Z, east: u.x === X, south: u.z === Z, west: u.x === -X })[side]),
    ).toBeTruthy()
    run(w, 6)
    expect(units.every((u) => Math.abs(u.x) < X && Math.abs(u.z) < Z)).toBeTruthy()
    expect(units.some((u) => u.role === 'bomber')).toBeTruthy()
    expect(units[0].branch).not.toEqual(units[1].branch)
    const eye = units.find((u) => u.role === 'e3')
    expect(eye.task).toBe('外围预警')
    expect(profile(eye).reach).toBe(0)
    w.s.raids[0].until = w.s.t
    run(w, 29)
    expect(w.s.raids).toHaveLength(0)
  }
})
test('each moving mount waits for its own pose and continuous light streaks follow the actor', () => {
  const w = sim()
  w.raid('air', 1, 0)
  const actor = w.assigned(0, 'ground').find((u) => u.role === 'flak')
  const target = w.s.units.find((u) => u.enemy)
  Object.assign(actor, { mode: 'road', h: Math.PI })
  Object.assign(target, { x: actor.x + 46, y: 12, z: actor.z, mode: 'flight' })
  w.reindex()
  cueMount(w, actor, target)
  const tick = () => {
    w.s.t += 0.05
    stepBeats(w, 0.05)
    updatePulses(w, 0.05)
  }
  tick()
  expect(actor.mount).toBeGreaterThan(2)
  expect(actor.burst).toBeFalsy()
  for (let i = 0; i < 25; i++) tick()
  expect(actor.tilt).toBeGreaterThan(0)
  expect(w.s.pulses.length).toBeGreaterThan(0)
  cueMount(w, actor, target)
  for (let i = 0; i < 19; i++) {
    target.z += 0.22
    tick()
  }
  expect(actor.mount).toBeGreaterThan(0)
  expect(w.effects.filter((e) => e.type === 'blink').length).toBeGreaterThan(18)
  actor.mode = 'cargo'
  tick()
  expect(actor.track).toBeFalsy()
  expect(actor.burst).toBeFalsy()
})
test('forward sprite cadence allows multiple distinct positions in one simulation step', () => {
  const w = sim()
  w.raid('air', 1, 0)
  const a = w.s.units.find((u) => u.enemy),
    b = w.s.units[0]
  Object.assign(a, { x: b.x - 50, z: b.z, y: b.y, mode: 'flight', h: 0 })
  w.reindex()
  beginBurst(w, a, b)
  for (let i = 0; i < 6; i++) {
    w.s.t += 0.05
    updatePulses(w, 0.05)
  }
  expect(w.s.pulses.length).toBeGreaterThan(6)
  expect(new Set(w.s.pulses.map((p) => p.x)).size).toBe(w.s.pulses.length)
  expect(b.hp).toBe(100)
})
test('arc clips start with actor pose, delay responses and keep their result on reload', () => {
  for (const d of [35, 120]) {
    for (const blocked of [true, false]) {
      const w = sim()
      const [a, b] = w.s.units
      Object.assign(a, { role: 'f35', h: 1.8, pitch: 0.1 })
      Object.assign(b, { x: a.x + d, z: a.z })
      w.rand = () => (blocked ? 0.1 : 0.7)
      castArc(w, a, b, 1)
      const e = w.effects.at(-1)
      expect(e).toMatchObject({ air: true, h: a.h, pitch: a.pitch })
      expect(e.beat).toContain('弹出')
      const clip = w.s.clips[0]
      expect(clip.outcome).toBe(blocked ? (d === 35 ? 'evade' : 'split') : 'hit')
      w.s.t = clip.reactAt - 0.01
      stepBeats(w, 0.01)
      expect(b.reaction).toBeUndefined()
      const reload = new Region({}, JSON.parse(JSON.stringify(w.s)))
      const other = reload.byId.get(b.id)
      reload.s.t = clip.reactAt + 0.01
      stepBeats(reload, 0.02)
      if (blocked) expect(other.reaction).toBe(d === 35 ? '机动规避' : '空中拦截')
      expect(other.hp).toBe(100)
      reload.s.t = clip.when + 0.01
      stepBeats(reload, 0.05)
      expect(other.hp < 100).toBe(!blocked)
      expect(reload.s.clips).toHaveLength(0)
    }
  }
})
test('reinforcements can join an encounter before delivery and resume without credit for a loss', () => {
  const w = sim(true)
  const id = w.order(0, 'air', 3)
  run(w, 3)
  const visitors = w.s.units.filter((u) => u.order === id)
  w.raid('air', { air: 3, side: 'south' }, 0)
  const r = w.s.raids[0]
  r.report = r.leave = true
  const foes = w.s.units.filter((u) => u.enemy)
  for (const [j, u] of foes.entries())
    Object.assign(u, { mode: 'flight', x: visitors[0].x + 85 + j * 9, z: visitors[0].z, y: 20 })
  w.reindex()
  assignWings(w)
  w.reindex()
  expect(visitors.filter((u) => u.contact === r.id).length).toBeGreaterThanOrEqual(2)
  w.encounter(r)
  expect(w.s.clips.some((e) => visitors.some((u) => u.id === e.target || u.id === e.source))).toBeTruthy()
  expect(w.s.arrived.air).toBe(0)
  w.loss(visitors[2])
  w.s.t += 11
  assignWings(w)
  expect(visitors.slice(0, 2).every((u) => u.mode === 'inbound' && u.order === id)).toBeTruthy()
  for (const u of foes) w.loss(u)
  w.s.clips = []
  w.s.decision = w.s.t
  run(w, 185)
  expect(w.s.orders).toHaveLength(0)
  expect(w.s.transitLoss).toBe(1)
  expect(w.s.arrived.air).toBe(2)
})
test('an unpaired arrival changes course when crossing returning traffic', () => {
  const w = sim()
  const id = w.order(0, 'air', 1)
  run(w, 2)
  const u = w.s.units.find((u) => u.order === id)
  w.raid('air', 1, 0)
  const r = w.s.raids[0]
  const foe = w.s.units.find((v) => v.enemy)
  Object.assign(foe, { x: u.x, z: u.z - 315, mode: 'flight' })
  r.leave = true
  passTraffic(w, r, [foe])
  expect(u.avoidUntil).toBeGreaterThan(w.s.t)
  expect(w.status(u)).toContain('绕行')
  const h = u.h
  run(w, 0.3)
  expect(Math.abs(u.h - h)).toBeGreaterThan(0.1)
})
test('one lane admits a following actor while the previous takeoff is still in progress', () => {
  const w = sim()
  const team = w.available(1, 'air').slice(0, 5)
  w.launch(team, w.zone(1))
  let shared = false
  for (let i = 0; i < 1300; i++) {
    w.step(0.05)
    if (team.filter((u) => u.mode === 'roll' || u.mode === 'climb').length >= 2) shared = true
  }
  expect(shared).toBe(true)
  expect(team.filter((u) => u.mode === 'flight').length).toBeGreaterThanOrEqual(4)
  w.validate()
})
