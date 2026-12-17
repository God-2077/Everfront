import { fields, layout, dist, point, nodes, clamp } from './map.js'
import { provision, empty, lowAmmo, needFuel, depotKind } from './stores.js'
import { move, slotPos, fly, circle, canLaunch, angle } from './motion.js'
import { withdrawal } from './campaign.js'
const roles = ['fueler', 'ammo', 'maint']
const dockTime = 1.2
const dockKeep = 2.2
const dockReach = 1.4
const dockAlign = 0.12
const slotBack = 4
const slotDrop = 0.9
const clearDock = (...units) => {
  for (const v of units) {
    if (!v) continue
    delete v.docking
    delete v.docked
    delete v.fueling
    delete v.dockT
    delete v.dockHp
    delete v.dockSelfHp
  }
}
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
  const u = w.make(i, 'ground', slot, roles[slot % 3])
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
    b.control ??= 100
    b.relief ??= 0
    b.fuel ??= i ? 2100 : 6500
    b.ammo ??= i ? 3200 : 9600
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
    if (!u.refuel && !u.receiver) {
      clearDock(u)
      delete u.airService
      delete u.joinFuel
      delete u.dockBlock
      delete u.refuelAlt
      delete u.refuelSpeed
    }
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
        (s.serviceVersion < 3 && !u.base))
    )
      Object.assign(u, slotPos(u))
  }
  s.serviceVersion = 3
}
function addJob(w, u, type) {
  if (!u.waitFor) {
    u.waitFor = type
    u.requestAt = w.s.t
    delete u.track
    delete u.burst
  }
}
function unpair(w, u) {
  const peer = w.byId.get(u.receiver || u.refuel)
  for (const v of [u, peer]) {
    if (!v) continue
    clearDock(v)
    delete v.airService
    delete v.joinFuel
    delete v.receiver
    delete v.refuel
    delete v.joinBy
    delete v.dockBlock
    delete v.refuelAlt
    delete v.refuelSpeed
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
export function emergencyRelease(w, u) {
  if (!u || u.dead || u.gone || u.kind !== 'air' || u.mode !== 'parked' || u.y > 0.01) return false
  const j = u.service
  if (j && (j.bay || j.type === 'hangar' || j.type === 'shop')) return false
  const waiting = u.waitFor === 'fueler' || u.waitFor === 'ammo'
  const serviced = j && (j.type === 'fueler' || j.type === 'ammo')
  if (!waiting && !serviced) return false
  if (j?.driver) {
    const d = w.byId?.get(j.driver)
    if (d && !d.dead) back(d)
  }
  delete u.service
  delete u.waitFor
  delete u.requestAt
  delete u.needHome
  return true
}
function assess(w, u) {
  if (u.dead || u.mode === 'waiting' || u.mode === 'cargo') return
  if (u.enemy) {
    if (!u.leaving && !w.raidIndex.get(u.wing)?.leave && (empty(u) || u.fuel < u.tank * 0.26 || u.hp < 0.2 * (u.maxHp ?? 100))) {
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
      u.hp >= 0.7 * (u.maxHp ?? 100) &&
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
          v.stock > 30 &&
          v.fuel > 0.48 * v.tank &&
          (v.mode === 'flight' || (canLaunch(v) && w.operable(v.base) && !w.s.bases[v.base].occupied)),
      )
      if (tank) {
        if (tank.mode === 'parked') w.launch([tank], w.zone(tank.base))
        u.refuel = tank.id
        tank.receiver = u.id
        u.joinBy = w.s.t + 350
        clearDock(u, tank)
        delete u.airService
        delete tank.airService
        delete u.joinFuel
        u.task = '空中加油 · 接近'
        tank.task = '空中加油 · 会合'
        w.log(tank.name + ' · 前往空中加油 ' + u.name, 'air')
        return
      }
    }
    if (empty(u) || u.hp < 0.31 * (u.maxHp ?? 100) || u.fuel < u.tank * 0.26 || u.needHome) {
      delete u.manual
      u.needHome = true
      withdrawal(w, u)
    }
  }
  if (u.manual && !u.needHome && u.fuel > u.tank * 0.14 && !empty(u) && u.hp >= 0.3 * (u.maxHp ?? 100)) return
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
      : u.hp < (u.maxHp ?? 100) - 0.01
        ? air
          ? u.heli
            ? 'maint'
            : 'hangar'
          : 'shop'
        : needFuel(u) || (request && (u.fuel < u.tank - 0.1 || (u.role === 'kc46' && u.stock < u.capacity)))
          ? 'fueler'
          : lowAmmo(u) ||
              (request &&
                (u.rounds < u.maxRounds ||
                  u.arcs < u.maxArcs ||
                  (u.bombs || 0) < (u.maxBombs || 0)))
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
function planStation(w, i, b) {
  const s = w.s,
    sites = facilities(s, i),
    units = s.units.filter((v) => !v.enemy && !v.dead && v.base === i)
  const depot = (type) => sites.find((p) => p.kind === type && p.hp > 0)
  for (const [slot, at] of Object.entries(b.missingStaff)) {
    if (s.settings.autoSupply && s.t >= at) {
      dispatchStaff(w, i, +slot, false)
      delete b.missingStaff[slot]
    }
  }
  if (b.occupied) return
  for (const [kind, key, rate, max] of [
    ['fuel', 'fuel', 5, i ? 2100 : 6500],
    ['store', 'ammo', 8, i ? 3200 : 9600],
  ]) {
    const p = depot(kind)
    if (p) b[key] = Math.min(max, b[key] + (rate * p.hp) / 100)
  }
  const drivers = units.filter(
    (u) =>
      u.staff && (u.mode === 'idle' || u.mode === 'returnStaff') && !u.service && !u.waitFor && !u.manual,
  )
  // Once clear of the doorway, the returning vehicle no longer owns the bay.
  const used = new Set(
    units
      .filter((u) => u.service && u.service.stage !== 'home')
      .map((u) => u.service.bay)
      .filter(Boolean),
  )
  const battery = depot('battery')
  if (battery && lowAmmo(battery) && !battery.service) addJob(w, battery, 'ammo')
  const queue = [...units, ...sites]
    .filter((u) => u.waitFor && !u.service && u.hp > 0)
    .sort((a, b) => a.requestAt - b.requestAt)
  for (const u of queue) {
    const type = u.waitFor
    if (type === 'hangar' || type === 'shop') {
      const bay = sites
        .filter((v) => v.kind === type && v.hp > 0 && !used.has(v.id))
        .sort((a, b) => dist(u, a) - dist(u, b))[0]
      if (!bay) continue
      used.add(bay.id)
      u.service = { bay: bay.id, type, stage: 'approach', start: u.hp }
      u.task = '前往' + bay.name
    } else {
      const d = drivers
        .filter(
          (d) =>
            !d.service &&
            d.hp >= 50 &&
            d.fuel > d.tank * 0.15 &&
            d.role === type &&
            (!d.capacity || d.stock >= d.capacity * 0.25),
        )
        .sort((a, b) => dist(a, u) - dist(b, u))[0]
      if (!d || !depot(depotKind[type])) continue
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
    if ((d.capacity && d.stock < d.capacity * 0.45) || d.fuel < d.tank * 0.3) {
      const p = depot(depotKind[d.role])
      if (p && !used.has(p.id)) {
        used.add(p.id)
        d.mode = 'idle'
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
    const h = Math.atan2(d.z - u.z, d.x - u.x)
    const p = point(u.x + Math.cos(h) * 3.8, u.z + Math.sin(h) * 3.8)
    if (dist(d, u) > 5.5 && !move(d, p, 6, dt)) return
    job.stage = u.service.stage = 'work'
  }
  const depot = w.s.sites.find((p) => p.base === d.base && p.kind === depotKind[type])
  if (!depot?.hp || b.occupied) {
    d.task = '等待设施恢复'
    u.service.text = d.task
    u.service.eta = null
    return
  }
  const rate = (dt * depot.hp) / 100
  let remain, speed
  if (type === 'maint') {
    speed = 2.4
    const maxHp = u.maxHp ?? 100
    u.hp = Math.min(maxHp, u.hp + rate * speed)
    remain = maxHp - u.hp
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
    const m = Math.min(
      Math.max(0, (u.maxBombs || 0) - (u.bombs || 0)),
      d.stock,
      Math.max(0, rate * speed - n - k),
    )
    u.bombs = (u.bombs || 0) + m
    d.stock -= m
    remain =
      u.maxArcs -
      u.arcs +
      u.maxRounds -
      u.rounds +
      Math.max(0, (u.maxBombs || 0) - (u.bombs || 0))
  }
  job.full ??= remain + rate * speed
  const data = { text: names[type], pct: 1 - remain / job.full, eta: remain / ((speed * depot.hp) / 100) }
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
    entry = point(p.x, p.z + 7)
  if (j.stage === 'approach') {
    if (move(u, entry, air ? 4.5 : 5, dt)) j.stage = 'enter'
  } else if (j.stage === 'enter') {
    if ((p.door || 0) > 0.94 && move(u, p, 2.4, dt)) j.stage = 'work'
  } else if (j.stage === 'work') {
    const maxHp = u.maxHp ?? 100
    const speed = ((air ? 1.7 : u.staff ? 3 : 2.2) * p.hp) / 100
    if (speed <= 0 || w.s.bases[u.base].occupied) {
      j.text = '等待厂房恢复'
      j.eta = null
      return
    }
    u.hp = Math.min(maxHp, u.hp + dt * speed)
    if (!air) {
      const b = w.s.bases[u.base],
        n = Math.min(u.tank - u.fuel, b.fuel, dt * 9)
      u.fuel += n
      b.fuel -= n
    }
    j.text = names[j.type]
    j.pct = (u.hp - j.start) / Math.max(1, maxHp - j.start)
    j.eta = (maxHp - u.hp) / speed
    if (u.hp >= maxHp) j.stage = 'exit'
  } else if (j.stage === 'exit') {
    j.text = '驶出厂房'
    if ((p.door || 0) > 0.94 && move(u, entry, 2.6, dt)) j.stage = 'home'
  } else {
    j.text = air ? '返回停机位' : '返回停车位'
    if (move(u, home(u), 5, dt)) {
      back(u)
      u.h = air ? -Math.PI / 2 : 0
      u.v = 0
    }
  }
  p.open ||=
    j.stage === 'enter' ||
    j.stage === 'exit' ||
    (j.stage === 'approach' && dist(u, p) < 15) ||
    (j.stage === 'work' && u.hp > 0.95 * (u.maxHp ?? 100))
}
export function doors(w, dt) {
  for (const p of w.s.sites)
    if (p.open || p.door) {
      p.door = clamp((p.door || 0) + (p.open ? dt : -dt) * 0.72, 0, 1)
      p.open = false
    }
}
function refuelTrack(u, t, dir, slot, alt, gap, along, dt) {
  if (gap > 30) {
    fly(u, slot, alt, Math.min(65, 19 + gap * 0.36), dt)
    return
  }
  const carrot = point(slot.x + dir.x * 24, slot.z + dir.z * 24)
  const desired = clamp(t.v - along * 0.9, Math.max(8, t.v - 14), t.v + 18)
  fly(u, carrot, alt, desired, dt)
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
  if (u.mode !== 'flight' || (!u.refuel && !u.receiver)) return false
  const t = w.byId.get(u.refuel || u.receiver)
  if (
    !t ||
    t.dead ||
    t.back ||
    u.back ||
    w.s.recall ||
    w.s.t > (u.joinBy || t.joinBy) ||
    u.fuel < u.tank * 0.16 ||
    t.fuel < t.tank * 0.16 ||
    (u.refuel ? t.receiver !== u.id : t.refuel !== u.id)
  ) {
    unpair(w, u)
    return false
  }
  if (u.receiver) {
    u.refuelAlt ??= clamp(u.y, 12, 45)
    u.refuelSpeed ??= clamp(u.v || 18, 16, 24)
    if (u.docked) u.task = '空中加油中'
    else if (u.docking) u.task = '空中加油 · 对接中'
    else u.task = '空中加油 · 会合'
    fly(
      u,
      point(u.x + Math.cos(u.h) * 90, u.z + Math.sin(u.h) * 90),
      u.refuelAlt,
      u.refuelSpeed,
      dt,
    )
    return true
  }
  const dir = { x: Math.cos(t.h), z: Math.sin(t.h) }
  const slot = point(t.x - dir.x * slotBack, t.z - dir.z * slotBack)
  const alt = (t.mode === 'flight' ? t.y : Math.max(12, t.y)) - slotDrop
  const along = (u.x - slot.x) * dir.x + (u.z - slot.z) * dir.z
  const gap = Math.hypot(u.x - slot.x, u.z - slot.z, u.y - alt)
  const aligned = Math.abs(angle(u.h - t.h)) < dockAlign
  if (t.mode !== 'flight') {
    u.task = '等待加油机起飞'
    t.task = '前往空中加油'
    clearDock(u, t)
    refuelTrack(u, t, dir, slot, alt, gap, along, dt)
    return true
  }
  if (t.docked) {
    if (gap > dockKeep || !aligned) {
      clearDock(u, t)
      u.task = '空中加油 · 接近'
      t.task = '空中加油 · 会合'
      refuelTrack(u, t, dir, slot, alt, gap, along, dt)
      return true
    }
    if (u.hp < (t.dockHp ?? u.hp) - 0.05 || t.hp < (t.dockSelfHp ?? t.hp) - 0.05) {
      clearDock(u, t)
      t.dockBlock = w.s.t + 4
      u.task = '空中加油 · 受击脱离'
      t.task = '受击脱离'
      refuelTrack(u, t, dir, slot, alt, gap, along, dt)
      return true
    }
    u.task = t.task = '空中加油中'
    u.docking = t.docking = false
    u.docked = t.docked = true
    u.fueling = t.fueling = true
    refuelTrack(u, t, dir, slot, alt, gap, along, dt)
    u.joinFuel ??= u.fuel
    const n =
      u.docked && t.docked && u.fueling && t.fueling
        ? Math.max(0, Math.min(dt * 6, u.tank - u.fuel, t.stock))
        : 0
    u.fuel += n
    t.stock -= n
    u.airService = t.airService = {
      text: u.task,
      pct: Math.round((100 * (u.fuel - u.joinFuel)) / Math.max(0.01, u.tank - u.joinFuel)),
      eta: Math.ceil(Math.min(t.stock, u.tank - u.fuel) / 6),
    }
    if (t.stock < 0.01 || u.fuel >= u.tank - 0.01) {
      t.back = true
      u.task = '空中加油完成'
      unpair(w, u)
    }
    return true
  }
  if (t.docking) {
    t.dockT = (t.dockT || 0) + dt
    u.docked = t.docked = false
    u.fueling = t.fueling = false
    u.docking = t.docking = true
    u.task = t.task = '空中加油 · 对接中'
    if (gap > dockReach || !aligned) {
      clearDock(u, t)
      u.task = '空中加油 · 接近'
      t.task = '空中加油 · 会合'
    } else if (t.dockT >= dockTime) {
      t.dockT = 0
      t.docking = u.docking = false
      t.docked = u.docked = true
      t.fueling = u.fueling = true
      t.dockHp = u.hp
      t.dockSelfHp = t.hp
      u.task = t.task = '空中加油中'
      u.joinFuel ??= u.fuel
    }
    refuelTrack(u, t, dir, slot, alt, gap, along, dt)
    return true
  }
  clearDock(u, t)
  if (gap <= dockReach && aligned && w.s.t >= (t.dockBlock || 0)) {
    t.docking = u.docking = true
    t.dockT = dt
    u.task = t.task = '空中加油 · 对接中'
    refuelTrack(u, t, dir, slot, alt, gap, along, dt)
    return true
  }
  u.task = '空中加油 · 接近'
  t.task = '空中加油 · 会合'
  refuelTrack(u, t, dir, slot, alt, gap, along, dt)
  return true
}
