import { test, expect } from '@playwright/test'
import { Region, issue, commandsFor, coverage } from '../src/sim/region.js'
import { dist, point, roads, onRoad, sectionAt } from '../src/sim/map.js'
import { cueMount, stepBeats, castArc } from '../src/sim/beats.js'
import { updatePulses } from '../src/sim/pulses.js'
import { contactPoint } from '../src/sim/docking.js'
import { scramble } from '../src/sim/support.js'
import { Traffic, obstacles } from '../src/sim/streets.js'
import { moveRoad, setRoad, move } from '../src/sim/motion.js'
import { composition } from '../src/sim/campaign.js'

const make = () => new Region({ autoSupply: false, autoFlight: false, pressure: 0 }, null, 234)
function run(w, seconds) {
  for (let i = 0; i < seconds * 20; i++) w.step(0.05)
  w.validate()
}

test('refuel latch needs pose, extension and stable contact, including after save', () => {
  let w = make()
  const s = w.s,
    t = s.units.find((v) => v.role === 'kc46'),
    u = s.units[0]
  Object.assign(t, { x: 400, y: 18, z: 300, mode: 'flight', receiver: u.id, v: 16, h: 0 })
  Object.assign(u, { fuel: 40, refuel: t.id, x: 395, y: 17, z: 300, v: 16, h: 0, joinBy: 200 })
  run(w, 0.8)
  expect(t.stock).toBe(t.capacity)
  run(w, 4)
  expect(t.docked).toBeTruthy()
  expect(dist(contactPoint(t, u), u)).toBeLessThan(0.01)
  const saved = new Region({}, JSON.parse(JSON.stringify(s)))
  const receiver = saved.byId.get(u.id),
    donor = saved.byId.get(t.id)
  receiver.z += 2
  run(saved, 0.2)
  expect(donor.stock).toBe(t.stock)
  expect(receiver.docked).toBe(false)
  run(saved, 7)
  expect(donor.stock).toBeLessThan(t.stock)
  run(w, 15)
  expect(u.fuel).toBeGreaterThan(100)
  expect(u.refuel).toBeUndefined()
})
test('a bomber carries only gravity drops and each survives the source independently', () => {
  const w = make(),
    s = w.s
  w.raid('air', { air: 1, objective: 'base', mix: { bomber: 1 } }, 0)
  const u = s.units.find((v) => v.enemy)
  const site = s.sites.find((p) => p.name === '指挥塔')
  Object.assign(u, { x: site.x - 46, z: site.z, y: 16, h: 0, v: 16, mode: 'flight', dropTarget: site.id })
  for (const v of [...s.units, ...s.sites]) if (!v.enemy) v.cool = 20
  expect(u.hp).toBe(200)
  expect(castArc(w, u, site, 1)).toBe(false)
  const release = []
  for (let i = 0; i < 40; i++) {
    w.step(0.05)
    for (const b of s.bombs)
      if (b.at === s.t) {
        expect(b.vx).toBeCloseTo(u.vx, 7)
        expect(b.vz).toBeCloseTo(u.vz, 7)
        expect(b.y).toBeCloseTo(u.y + 0.08, 7)
        release.push(b.at)
      }
  }
  expect(release).toHaveLength(4)
  expect(release[1] - release[0]).toBeCloseTo(0.3)
  expect(u.bombs).toBe(12)
  expect(s.bombs[0].y).toBeLessThan(s.bombs[1].y)
  w.loss(u)
  const resume = new Region({}, JSON.parse(JSON.stringify(s)))
  run(resume, 3)
  expect(resume.s.sites.find((p) => p.id === site.id).hp).toBeLessThan(100)
  expect(resume.s.bombs).toHaveLength(0)
})
test('flak drops locks and coasts harmlessly through landing, other units can hit the apron', () => {
  const w = make(),
    s = w.s
  const u = w.make(0, 'ground', 0, 'flak', true),
    v = s.units[0]
  Object.assign(u, { mode: 'raid', x: 0, z: 0, h: 0 })
  Object.assign(v, { mode: 'flight', x: 65, z: 0, y: 14 })
  w.reindex()
  const tick = () => {
    s.t += 0.05
    stepBeats(w, 0.05)
    updatePulses(w, 0.05)
  }
  for (const mode of ['approach', 'final', 'liftFinal', 'taxi', 'taxiIn', 'parked']) {
    v.mode = mode
    cueMount(w, u, v)
    tick()
    expect(u.track).toBeFalsy()
  }
  v.mode = 'flight'
  cueMount(w, u, v)
  for (let i = 0; i < 5; i++) tick()
  const n = u.rounds
  expect(s.pulses.length).toBeGreaterThan(0)
  const x = s.pulses[0].x
  v.mode = 'final'
  tick()
  expect(s.pulses[0].x).toBeGreaterThan(x)
  expect(u.track).toBeFalsy()
  let faded = false
  for (let i = 0; i < 25; i++) {
    tick()
    faded ||= s.afterglow?.some((p) => p.fade < 1 && p.fade > 0)
  }
  expect(faded).toBeTruthy()
  expect(v.hp).toBe(100)
  expect(u.rounds).toBe(n)
  const tank = w.make(0, 'ground', 0, 'guard', true)
  Object.assign(tank, { x: 0, z: 0, h: 0 })
  Object.assign(v, { mode: 'parked', y: 0 })
  cueMount(w, tank, v)
  for (let i = 0; i < 20; i++) tick()
  expect(v.hp).toBeLessThan(100)
  expect(coverage(tank)).toBeLessThan(coverage({ ...v, mode: 'flight' }))
})
test('emergency dispatch releases travelling drivers but never an active job', () => {
  const w = make(),
    s = w.s
  s.settings.autoFlight = true
  const [a, b, c] = s.units.filter((v) => v.base === 0 && v.fast && v.mode === 'parked')
  const d = s.units.find((v) => v.role === 'ammo')
  for (const v of [a, b, c]) Object.assign(v, { waitFor: 'ammo', arcs: 2, rounds: 20 })
  d.service = { type: 'ammo', unit: a.id, stage: 'travel' }
  a.service = { type: 'ammo', driver: d.id, stage: 'travel' }
  b.service = { type: 'ammo', stage: 'work' }
  c.fuel = 5
  scramble(w, [a, b, c], s.bases[0], [{ air: 6, ground: 0, close: true }])
  expect([a.waitFor, a.service, d.service]).toEqual([undefined, undefined, undefined])
  expect([b.waitFor, c.waitFor]).toEqual(['ammo', 'ammo'])
  expect(a.mode).toBe('parked')
  w.launch([a], w.zone(0))
  run(w, 0.5)
  expect(a.mode).toBe('taxi')
})
test('logistics actions are restricted both in the palette and in issue()', () => {
  const w = make()
  const d = w.s.units.find((v) => v.role === 'fueler')
  const target = w.make(0, 'ground', 0, 'truck', true)
  w.reindex()
  expect(commandsFor(d)).not.toContain('chase')
  expect(issue(w, [d.id], 'chase', null, target.id)).toBe(0)
  expect(commandsFor(target)).not.toContain('repair')
  expect(issue(w, [d.id], 'move', point(30, 30))).toBe(1)
})
test('a service truck goes round all rotor pads and buildings even after an obstruction', () => {
  const traffic = new Traffic()
  const u = { kind: 'ground', staff: true, x: -15, z: 38, id: 1, mode: 'returnStaff', y: 0, h: 0 }
  const stop = point(102, 50)
  const stuck = { ...u, x: 6, z: 39, id: 2, mode: 'idle' }
  let done = false,
    min = Infinity
  for (let i = 0; i < 1300; i++) {
    traffic.begin([u, stuck])
    const before = { ...u }
    done = move(u, stop, 6, 0.05)
    if (dist(u, before) > 0.3001) throw Error('discontinuous drive')
    if (obstacles[0].some((p) => Math.abs(p.x - u.x) < p.a && Math.abs(p.z - u.z) < p.b))
      throw Error('entered protected area ' + JSON.stringify(u))
    min = Math.min(min, dist(u, stuck))
    if (done) break
  }
  expect(min).toBeGreaterThan(3.4)
  expect(done).toBeTruthy()
})
test('forty cars pass an occupied lane on a broken link without jumping', () => {
  const w = make(),
    r = roads[8]
  const group = Array.from({ length: 40 }, (_, rank) => {
    const u = w.make(0, 'ground', 0, 'guard', true)
    const s = 110 + rank * 5
    setRoad(u, 5, 0)
    return Object.assign(u, onRoad(r, s), { road: 8, dir: -1, s, h: -Math.PI / 2 })
  })
  const block = { ...group[0], id: -1, mode: 'idle', ...onRoad(r, 68) }
  w.s.health[sectionAt(r, 55).i] = 0
  const live = new Set(group)
  for (let i = 0; i < 3000 && live.size; i++) {
    w.s.t += 0.05
    w.streets.begin([...live, block])
    for (const u of live) {
      const { x, z } = u
      if (moveRoad(w, u, 0.05)) live.delete(u)
      if (dist({ x, z }, u) > 0.61 || dist(u, block) < 3.4) throw Error('invalid displacement')
    }
  }
  expect(live.size).toBe(0)
})
test('mixed roster interleaves, cross-country slots survive transit, compact once after loss', () => {
  const w = make(),
    mix = { guard: 4, flak: 4, shield: 4 }
  const order = composition('ground', 12, { mix })
  expect(new Set(order.slice(0, 3)).size).toBe(3)
  w.raid('ground', { ground: 12, mix, side: 'east', objective: 'base' }, 0)
  const team = w.s.units.filter((u) => u.enemy)
  run(w, 50)
  const slots = () => team.map((u) => u.carSlot)
  const prior = slots(),
    p = { ...team[0] }
  run(w, 90)
  expect(slots()).toEqual(prior)
  expect(dist(team[0], p)).toBeGreaterThan(475)
  w.loss(team[2])
  run(w, 25)
  expect(team.filter((u) => !u.dead).map((u) => u.carSlot)).toEqual(Array.from({ length: 11 }, (_, i) => i))
  const after = slots()
  run(w, 30)
  expect(slots()).toEqual(after)
})
test('long mixed air leg preserves bomber and escort slots without slowing the formation', () => {
  const w = make()
  w.raid('air', { air: 10, mix: { bomber: 6, f15: 4 }, objective: 'base', side: 'west', formation: 'one' }, 0)
  run(w, 50)
  const team = w.s.units.filter((v) => v.enemy)
  const slot = () => team.map((v) => [v.guide, v.flightSlot])
  const initial = slot(),
    p = { ...team[0] }
  run(w, 150)
  expect(slot()).toEqual(initial)
  expect(dist(team[0], p)).toBeGreaterThan(5000)
  expect(team.every((u) => !u.dead && dist(u, team[0]) < 90)).toBeTruthy()
  // Remove defensive fire as a variable but leave the full route, target selection
  // and withdrawal clock autonomous. The slower lead must arrive before expiry.
  for (const u of [...w.s.units, ...w.s.sites]) if (!u.enemy) u.cool = 1000
  run(w, 350)
  expect(team.filter((u) => u.role === 'bomber' && u.bombs <= 12).length).toBeGreaterThanOrEqual(2)
  expect(w.s.sites.some((u) => u.hp < 100)).toBeTruthy()
})

test('ground and air actors autonomously recognize parked aircraft and release on takeoff', () => {
  for (const [kind, role] of [
    ['air', 'f35'],
    ['ground', 'guard'],
  ]) {
    const w = make(),
      s = w.s
    w.raid(kind, { [kind]: 1, objective: 'base', mix: { [role]: 1 } }, 0)
    const v = s.units.find((a) => a.kind === 'air' && a.mode === 'parked')
    const u = s.units.find((a) => a.enemy)
    Object.assign(u, {
      x: v.x - 8,
      z: v.z,
      h: 0,
      mode: kind === 'ground' ? 'raid' : 'flight',
      rank: 0,
      y: kind === 'ground' ? 0 : 8,
    })
    w.reindex()
    w.encounter(s.raids[0])
    expect(u.track || u.burst?.target || s.clips.find((c) => c.source === u.id)?.target).toBe(v.id)
    Object.assign(v, { mode: 'climb', y: 2 })
    stepBeats(w, 0.05)
    updatePulses(w, 0.05)
    expect(u.track).toBeFalsy()
  }
})
