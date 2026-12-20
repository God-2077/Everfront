import { unpair, rendezvousFuel, stowBoom } from './docking.js'
import { deployment, fields, layout, dist, point, nodes, clamp } from './map.js'
import { provision, empty, lowAmmo, needFuel, depotKind, weaponBlocked } from './stores.js'
import { move, slotPos, along, taxiPath, canLaunch } from './motion.js'
import { taxiRadius } from './streets.js'
import { withdrawal } from './campaign.js'
const carriesSupplies = (type) => type === 'fueler' || type === 'ammo'
const names = { fueler: '加油', ammo: '装载弹药', maint: '机务检修', shop: '车辆检修', hangar: '入库检修' }
const facilities = (s, i) => s.sites.filter((p) => p.base === i)
const getSite = (w, id) => w.s.sites.find((p) => p.id === id)
const home = (u) => (u.staff ? layout[u.base].bays[u.slot] : slotPos(u))
const back = (u) => {
  u.mode = u.staff ? 'returnStaff' : u.kind === 'air' ? 'parked' : 'idle'
  delete u.service
  delete u.waitFor
}
function dispatchStaff(w, i, slot, initial) {
  const u = w.make(i, 'ground', slot, deployment[i].staff[slot])
  u.staff = true
  u.task = '后勤待命'
  Object.assign(u, initial ? layout[i].bays[slot] : nodes[fields[i].entry])
  if (!initial) {
    Object.assign(u, { mode: 'waiting', at: w.s.t + slot * 0.7, entry: fields[i].entry, replacement: true })
    w.log(fields[i].name + ' · 外援派出' + u.name, 'air')
  }
}
export function initSupport(w) {
  const { s } = w
  for (const [i, b] of s.bases.entries()) {
    b.control ??= deployment[i].control
    b.relief ??= 0
    b.fuel ??= deployment[i].fuel
    b.ammo ??= deployment[i].ammo
    b.missingStaff ??= {}
    if (!s.serviceVersion) for (const slot of layout[i].bays.keys()) dispatchStaff(w, i, slot, true)
    for (const p of facilities(s, i)) {
      const base = layout[i].sites.find((k) => k.id === p.id)
      if (base && p.kind === 'radar') {
        p.z = base.z
        p.x = base.x
      }
      if (p.kind === 'battery') {
        p.role = 'battery'
        provision(p)
      }
    }
  }
  for (const u of s.units) {
    provision(u)
    if (
      !u.enemy &&
      u.kind === 'ground' &&
      !u.staff &&
      !u.dead &&
      u.mode === 'idle' &&
      !u.manual &&
      !u.service &&
      (!s.serviceVersion ||
        (s.serviceVersion < 2 && u.base && u.slot >= 9) ||
        (s.serviceVersion < 4 && !u.base))
    )
      Object.assign(u, slotPos(u))
  }
  s.serviceVersion = 4
}
function addJob(w, u, type) {
  if (!u.waitFor) {
    u.waitFor = type
    u.requestAt = w.s.t
    if (weaponBlocked(u)) {
      delete u.track
      delete u.burst
      u.trackingUntil = 0
    }
  }
}
export function scramble(w, air, b, inbound) {
  const urgent =
    b.occupied || w.s.recall || !w.s.settings.autoFlight
      ? []
      : inbound.filter((r) => r.close || r.approaching)
  for (const u of air) if (u.scramble && !urgent.length) delete u.scramble
  if (!urgent.length) return
  for (const u of air) {
    if (
      u.mode !== 'parked' ||
      u.manual ||
      !['ammo', 'fueler'].includes(u.waitFor) ||
      u.service?.stage === 'work' ||
      u.hp < 65 ||
      !urgent.some((r) => w.capable(u, r))
    )
      continue
    const scarce = b.fuel < 100 || b.ammo < 120
    if (
      u.fuel < u.tank * (scarce || urgent.some((r) => r.close) ? 0.33 : 0.41) ||
      (u.arcs < 2 && u.rounds < 25) ||
      (!u.heli && !w.operable(u.base, slotPos(u).s))
    )
      continue
    dropService(w, u)
    delete u.needHome
    u.readyAt = w.s.t
    u.scramble = true
  }
}
export function dropService(w, u) {
  if (u.receiver || u.refuel) unpair(w, u)
  if (u.service) {
    const partner = w.byId.get(u.service.driver || u.service.unit) || getSite(w, u.service.unit)
    if (partner && !partner.dead) {
      if (partner.staff) back(partner)
      else delete partner.service
    }
  }
  if (u.staff) w.s.bases[u.base].missingStaff[u.slot] = w.s.t + 25
  delete u.service
  delete u.waitFor
}
function assess(w, u) {
  if (u.dead || u.mode === 'waiting' || u.mode === 'cargo') return
  if (u.enemy) {
    if (!u.leaving && !w.raidIndex.get(u.wing)?.leave && (empty(u) || u.fuel < u.tank * 0.26 || u.hp < 20)) {
      delete u.manual
      withdrawal(w, u)
    }
    return
  }
  // A stopped aircraft keeps its taxi route and reservation during refuelling.
  if (!u.service && !u.order && !u.lift && !u.fuel && (u.staff || (u.kind === 'air' && !u.y))) {
    addJob(w, u, 'fueler')
    return
  }
  if (u.scramble) {
    if (u.mode === 'parked' && w.s.bases[u.base].threat && !w.s.recall) return
    delete u.scramble
  }
  if (u.staff || u.order || u.escort || u.lift || u.job || u.service || u.receiver || u.refuel) return
  const air = u.kind === 'air'
  if (air && u.mode === 'flight' && !u.back) {
    if (u.cover != null && u.cover !== u.base && !w.s.bases[u.cover].threat && w.s.t - u.since > u.duration) {
      u.back = true
      return
    }
    if (
      !u.heli &&
      u.role !== 'kc46' &&
      !u.manual &&
      !u.assignment &&
      u.cover == null &&
      !u.needHome &&
      u.fuel < u.tank * 0.47 &&
      u.fuel > u.tank * 0.24 &&
      u.hp >= 70 &&
      !empty(u) &&
      w.s.settings.autoFlight &&
      !w.s.recall
    ) {
      const tank = w.s.units.find(
        (v) =>
          !v.enemy &&
          !v.dead &&
          v.role === 'kc46' &&
          !v.receiver &&
          !v.service &&
          !v.manual &&
          !v.back &&
          !v.retracting &&
          !(v.boom > 0) &&
          v.stock > 30 &&
          v.fuel > 0.48 * v.tank &&
          (v.mode === 'flight' || (canLaunch(v) && w.operable(v.base) && !w.s.bases[v.base].occupied)),
      )
      if (tank) {
        if (tank.mode === 'parked') w.launch([tank], w.zone(tank.base))
        u.refuel = tank.id
        tank.receiver = u.id
        u.joinBy = w.s.t + 350
        w.log(tank.name + ' · 前往空中加油 ' + u.name, 'air')
        return
      }
    }
    if (empty(u) || u.hp < 31 || u.fuel < u.tank * 0.26 || u.needHome) {
      delete u.manual
      u.needHome = true
      withdrawal(w, u)
    }
  }
  if (u.manual && !u.needHome && u.fuel > u.tank * 0.14 && !empty(u) && u.hp >= 30) return
  if (!air && u.manual) {
    if (!u.needHome) u.needHome = true
    delete u.manual
    u.mode = 'parking'
  }
  if (!air && !['idle', 'parking', 'round'].includes(u.mode)) return
  if (!air && u.mode !== 'idle' && u.fuel > 0) return
  if (air && u.mode !== 'parked') return
  // A damaged engineering vehicle can finish restoring its own workshop.
  if (u.role === 'engineer' && u.fuel > 1 && w.s.sites.some((p) => p.base === u.base && p.hp < 100)) {
    delete u.waitFor
    delete u.needHome
    return
  }
  if (u.waitFor) return
  const request = u.needHome
  const type =
    u.fuel <= 0
      ? 'fueler'
      : u.hp < 99.99
        ? air
          ? u.heli
            ? 'maint'
            : 'hangar'
          : 'shop'
        : needFuel(u) || (request && (u.fuel < u.tank - 0.1 || (u.role === 'kc46' && u.stock < u.capacity)))
          ? 'fueler'
          : lowAmmo(u) || (request && (u.rounds < u.maxRounds || u.arcs < u.maxArcs))
            ? 'ammo'
            : null
  if (type) {
    if (!air && u.fuel > 0 && dist(u, home(u)) > 2) {
      u.mode = 'parking'
      return
    }
    if (!air) u.mode = 'idle'
    addJob(w, u, type)
  } else delete u.needHome
}
export function restoreStaff(w, i, b) {
  const s = w.s
  for (const [slot, at] of Object.entries(b.missingStaff)) {
    if (s.settings.autoSupply && s.t >= at) {
      dispatchStaff(w, i, +slot, false)
      delete b.missingStaff[slot]
    }
  }
}
// A hangar row has a single rear taxi lane. Reserve only the part swept
// between the stand and the door, including clearance for both turns.
const aisleZ = (u) => home(u).z - 6.5
function hangarLane(u, bay) {
  const pad = home(u)
  const margin = taxiRadius(u) + 0.2
  return {
    row: pad.s,
    left: Math.min(pad.x, bay.x) - margin,
    right: Math.max(pad.x, bay.x) + margin,
  }
}
const overlaps = (a, b) => a.row === b.row && a.left < b.right && b.left < a.right

function planStation(w, i, b) {
  const s = w.s,
    sites = facilities(s, i),
    units = s.units.filter((v) => !v.enemy && !v.dead && v.base === i)
  const depot = (type) => sites.find((p) => p.kind === type && p.hp > 0)
  if (b.occupied) return
  for (const [kind, key, rate, max] of [
    ['fuel', 'fuel', 5, deployment[i].fuelCapacity],
    ['store', 'ammo', 8, deployment[i].ammoCapacity],
  ]) {
    const health = sites.reduce((n, p) => n + (p.kind === kind ? p.hp : 0), 0)
    if (health) b[key] = Math.min(max, b[key] + (rate * health) / 100)
  }
  const drivers = units.filter(
    (u) =>
      u.staff && (u.mode === 'idle' || u.mode === 'returnStaff') && !u.service && !u.waitFor && !u.manual,
  )
  // Rebuild reservations from live jobs so destruction and reload cannot
  // leave stale locks. Finished repairs get first use of the return lane.
  const lanes = []
  const exits = []
  for (const u of units) {
    const j = u.service
    if (j?.type !== 'hangar') continue
    const bay = getSite(w, j.bay)
    if (!bay) continue
    const lane = hangarLane(u, bay)
    if (j.stage === 'work') {
      if (u.hp >= 100) exits.push({ j, lane })
      // A wide airframe can protrude into the rear aisle even inside.
      else if (taxiRadius(u) + 3.2 > aisleZ(u) - bay.z) lanes.push(lane)
    } else lanes.push(lane)
  }
  for (const { j, lane } of exits) {
    if (lanes.some((other) => overlaps(lane, other))) continue
    j.stage = 'exit'
    lanes.push(lane)
  }
  const used = new Set(
    units
      .filter((u) => u.service && (u.service.type === 'hangar' || u.service.stage !== 'home'))
      .map((u) => u.service.bay)
      .filter(Boolean),
  )
  for (const battery of sites.filter((p) => p.kind === 'battery' && p.hp > 0))
    if (battery && lowAmmo(battery) && !battery.service) addJob(w, battery, 'ammo')
  const queue = [...units, ...sites]
    .filter((u) => u.waitFor && !u.service && u.hp > 0)
    .sort((a, b) => a.requestAt - b.requestAt)
  for (const u of queue) {
    const type = u.waitFor
    if (type === 'hangar' || type === 'shop') {
      const bay = sites
        .filter(
          (v) =>
            v.kind === type &&
            v.hp > 0 &&
            !used.has(v.id) &&
            (type !== 'hangar' || Math.abs(home(u).z - v.z) < 20),
        )
        .sort((a, b) => dist(u, a) - dist(u, b))
        .find((v) => {
          if (type !== 'hangar') return true
          const lane = hangarLane(u, v)
          return !lanes.some((other) => overlaps(lane, other))
        })
      if (!bay) continue
      if (type === 'hangar') lanes.push(hangarLane(u, bay))
      used.add(bay.id)
      u.task = '前往' + bay.name
      u.service = { bay: bay.id, type, stage: 'approach', start: u.hp, text: u.task }
    } else {
      const offline = !depot(depotKind[type])
      if (offline && !carriesSupplies(type)) continue
      const d = drivers
        .filter(
          (d) =>
            !d.service &&
            (offline || !d.reloadRequested) &&
            d.hp >= 50 &&
            d.fuel > (offline ? 0 : d.tank * 0.15) &&
            d.role === type &&
            (!d.capacity || d.stock >= (offline ? 0.001 : d.capacity * 0.25)),
        )
        .sort((a, b) => dist(a, u) - dist(b, u))[0]
      if (!d) continue
      d.mode = 'idle'
      d.service = { type, unit: u.id, stage: 'travel' }
      d.task = '前往 ' + u.name
      u.service = { type, driver: d.id, stage: 'travel', start: u.hp, text: '等待' + d.name }
    }
  }
  for (const d of drivers) {
    if (d.service) continue
    if (d.mode === 'idle' && d.hp < 100 && depot('shop')) {
      addJob(w, d, 'shop')
      continue
    }
    if (d.reloadRequested || (d.capacity && d.stock < d.capacity * 0.45) || d.fuel < d.tank * 0.3) {
      const p = sites
        .filter((p) => p.kind === depotKind[d.role] && p.hp && !used.has(p.id))
        .sort((a, b) => dist(a, d) - dist(b, d))[0]
      if (p && !used.has(p.id)) {
        used.add(p.id)
        d.mode = 'idle'
        delete d.reloadRequested
        d.service = { bay: p.id, type: d.role, stage: 'reload' }
        d.task = '前往仓库补充'
      }
    }
  }
}
export function planServices(w) {
  for (const u of w.s.units) assess(w, u)
  w.s.bases.forEach((b, i) => planStation(w, i, b))
}
export function progress(u) {
  const j = u.service
  if (u.airService) return u.airService
  if (!j) return u.waitFor ? { text: '排队 · ' + names[u.waitFor], pct: 0, eta: null } : null
  return {
    text: j.text || u.task || names[j.type],
    pct: Math.floor(100 * (j.pct || 0)),
    eta: j.eta == null ? null : Math.ceil(j.eta),
  }
}
function supply(w, d, u, dt) {
  const b = w.s.bases[d.base],
    type = d.role
  const job = d.service
  const p = job.bay && getSite(w, job.bay)
  if (job.stage === 'reload') {
    // Release the reservation even if the depot was lost on the way there.
    if (!p || (!p.hp && carriesSupplies(type))) {
      back(d)
      d.task = '返回待命'
      return
    }
    const pos = point(p.x - 5.4, p.z + 6.5)
    if (!move(d, pos, 6, dt)) return
    if (!p.hp || b.occupied) {
      d.task = '等待仓储恢复'
      job.eta = null
      return
    }
    const key = type === 'ammo' ? 'ammo' : 'fuel'
    const amount = Math.min(b[key], (dt * 32 * p.hp) / 100, d.capacity - d.stock)
    b[key] -= amount
    d.stock += amount
    if (d.fuel < d.tank) {
      const n = Math.min(d.tank - d.fuel, b.fuel, dt * 14)
      b.fuel -= n
      d.fuel += n
    }
    d.task = '仓库装车'
    job.pct = d.capacity ? d.stock / d.capacity : d.fuel / d.tank
    job.eta = Math.max((d.capacity - d.stock) / 32, (d.tank - d.fuel) / 14)
    if (d.stock >= d.capacity && d.fuel >= d.tank) back(d)
    return
  }
  if (!u || u.dead || !u.hp || u.service?.driver !== d.id) {
    if (u?.service?.driver === d.id) delete u.service
    back(d)
    return
  }
  if (job.stage === 'travel') {
    if (u.heli) {
      // Connect from the perimeter. A hose may reach an inner stand, a truck may not.
      const { serviceZ } = home(u)
      const z = serviceZ == null ? u.z + 6 : fields[u.base].z + serviceZ
      const stop = point(u.x, z)
      if (dist(d, stop) > 1.7 && !move(d, stop, 6, dt)) return
    } else {
      // Stay off the taxi lane at the nose of a parked aircraft.
      const h = u.kind === 'air' && u.mode === 'parked' ? -Math.PI / 2 : Math.atan2(d.z - u.z, d.x - u.x)
      const stop = point(u.x + Math.cos(h) * 3.8, u.z + Math.sin(h) * 3.8)
      if (dist(d, u) > 5.5 && !move(d, stop, 6, dt)) return
    }
    job.stage = u.service.stage = 'work'
  }
  // Mobile deliveries draw from onboard stock. Only maintenance needs a live workshop.
  const efficiency = carriesSupplies(type)
    ? 1
    : w.s.sites.reduce(
        (best, site) =>
          site.base === d.base && site.kind === depotKind[type] ? Math.max(best, site.hp / 100) : best,
        0,
      )
  if (!efficiency || b.occupied) {
    d.task = '等待设施恢复'
    u.service.text = d.task
    u.service.eta = null
    return
  }
  const rate = dt * efficiency
  let remain, speed
  if (type === 'maint') {
    speed = 2.4
    u.hp = Math.min(100, u.hp + rate * speed)
    remain = 100 - u.hp
  } else if (type === 'fueler') {
    speed = 10
    const n = Math.min(u.tank - u.fuel, d.stock, rate * speed)
    u.fuel += n
    d.stock -= n
    if ((u.role === 'kc46' || u.role === 'fueler') && u.fuel >= u.tank) {
      const k = Math.min(u.capacity - u.stock, d.stock, rate * speed)
      d.stock -= k
      u.stock += k
    }
    remain = u.tank - u.fuel + (['kc46', 'fueler'].includes(u.role) ? u.capacity - u.stock : 0)
  } else {
    speed = 22
    const n = Math.min(u.maxArcs - u.arcs, d.stock, rate * speed)
    u.arcs += n
    d.stock -= n
    const k = Math.min(u.maxRounds - u.rounds, d.stock, rate * speed - n)
    u.rounds += k
    d.stock -= k
    remain = u.maxArcs - u.arcs + u.maxRounds - u.rounds
  }
  job.full ??= remain + rate * speed
  const data = { text: names[type], pct: 1 - remain / job.full, eta: remain / (speed * efficiency) }
  Object.assign(job, data)
  Object.assign(u.service, data)
  d.task = names[type]
  if (remain < 0.001 || (d.capacity && d.stock < 0.001)) {
    if (remain < 0.001) delete u.waitFor
    delete u.service
    back(d)
  }
}
function bayWork(w, u, j, dt) {
  const p = getSite(w, j.bay)
  if (!p) {
    back(u)
    return
  }
  const air = u.kind === 'air',
    entry = point(p.x, air ? aisleZ(u) : p.z + 7)
  const traverse = (dest, speed) => {
    if (!air) return move(u, dest, speed, dt)
    if (!j.route)
      j.route = taxiPath(u, [
        [u.x, entry.z, 0, speed],
        [dest.x, entry.z, 0, speed],
        [dest.x, dest.z, 0, speed],
      ])
    u.path = j.route
    const done = along(u, dt)
    if (done) {
      delete j.route
      u.v = 0
    }
    return done
  }
  if (j.stage === 'approach') {
    const x = u.x,
      z = u.z
    if ((!air || p.hp > 0) && traverse(entry, air ? 4.5 : 5)) {
      j.stage = 'enter'
      j.text = air ? '进入机库' : '驶入维修厂'
    } else if (air) {
      // A restored save can already have opposing aircraft on this lane.
      // Withdraw the inbound flight along its own aisle, preserving its
      // original queue age. Never interrupt a repair or force past a peer.
      j.stopped = x === u.x && z === u.z ? (j.stopped ?? 0) + dt : 0
      if (j.stopped > 4 || p.hp <= 0) {
        j.stage = 'yield'
        j.text = '退回机位等待通道'
        const pad = home(u)
        const via =
          Math.abs(u.x - pad.x) < 0.1
            ? []
            : [
                [u.x, entry.z, 0, 3],
                [pad.x, entry.z, 0, 3],
              ]
        u.path = j.route = taxiPath(u, [...via, [pad.x, pad.z, 0, 3]])
      }
    }
  } else if (j.stage === 'enter') {
    if ((p.door || 0) > 0.94 && move(u, p, 2.4, dt)) j.stage = 'work'
  } else if (j.stage === 'work') {
    const speed = ((air ? 1.7 : u.staff ? 3 : 2.2) * p.hp) / 100
    if (speed <= 0 || w.s.bases[u.base].occupied) {
      j.text = '等待厂房恢复'
      j.eta = null
      return
    }
    u.hp = Math.min(100, u.hp + dt * speed)
    if (!air) {
      const b = w.s.bases[u.base],
        n = Math.min(u.tank - u.fuel, b.fuel, dt * 9)
      u.fuel += n
      b.fuel -= n
    }
    j.text = names[j.type]
    j.pct = (u.hp - j.start) / Math.max(1, 100 - j.start)
    j.eta = (100 - u.hp) / speed
    if (u.hp >= 100) {
      if (air) j.text = '等待出库通道'
      else j.stage = 'exit'
    }
  } else if (j.stage === 'exit') {
    j.text = '驶出厂房'
    if ((p.door || 0) > 0.94 && move(u, entry, 2.6, dt)) j.stage = 'home'
  } else {
    if (j.stage !== 'yield') j.text = air ? '返回停机位' : '返回停车位'
    if (traverse(home(u), 5)) {
      back(u)
      if (j.stage === 'yield') u.waitFor = 'hangar'
      u.h = air ? -Math.PI / 2 : 0
      u.v = 0
    }
  }
  p.open ||=
    j.stage === 'enter' ||
    j.stage === 'exit' ||
    (j.stage === 'approach' && dist(u, p) < 15) ||
    (j.stage === 'work' && u.hp > 95)
}
export function doors(w, dt) {
  for (const p of w.s.sites)
    if (p.open || p.door) {
      p.door = clamp((p.door || 0) + (p.open ? dt : -dt) * 0.72, 0, 1)
      p.open = false
    }
}
export function serviceMove(w, u, dt) {
  const j = u.service
  if (j) {
    if (j.bay && j.stage !== 'reload') bayWork(w, u, j, dt)
    else if (u.staff && !j.driver) supply(w, u, w.byId.get(j.unit) || getSite(w, j.unit), dt)
    return true
  }
  if (u.staff && u.mode === 'returnStaff') {
    u.task = '返回保障区'
    if (move(u, home(u), 6, dt)) {
      u.mode = 'idle'
      u.task = '后勤待命'
      u.h = 0
    }
    return true
  }
  if (u.staff && u.mode === 'parking') {
    back(u)
    return true
  }
  if (u.waitFor) return true
  if (u.retracting) return stowBoom(w, u, dt)
  if (u.mode !== 'flight' || (!u.refuel && !u.receiver)) return false
  return rendezvousFuel(w, u, dt)
}
