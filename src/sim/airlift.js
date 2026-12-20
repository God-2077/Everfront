import { assets, fields, layout, point, dist, nodes, roads, sections, roadFactor, X, Z, clamp } from './map.js'
import { clearLandingZone, landingSite, roadPoint } from './road-landing.js'
import { maxTaxiRadius, taxiRadius } from './streets.js'
import {
  runwayAvailable,
  bookRunway,
  crossingAprons,
  connector,
  mustYieldExit,
  taxiPath,
  openThreshold,
  move,
  along,
  approach,
  release,
  slotPos,
  canLaunch,
  fly,
  circle,
  setRoad,
} from './motion.js'

// Transports are normal roster aircraft. A lift reserves a vehicle's original
// slot until boarding and its receiving slot until it is unloaded.
export const carrierType = (u) =>
  assets[u.role]?.capabilities.includes('lift') ? (assets[u.role].capabilities.includes('rotor') ? 'heli' : 'plane') : null
export const liftNames = { plane: '运输机', heli: '运输直升机' }
const apron = (i) => layout[i].apron
// Turns can carry a holding helicopter just outside its initial approach radius.
const heliApproach = (m) => (m.waitSince == null ? 22 : 40)

// Keep arrival times on the flights so the queue survives a save, but a
// cancelled, lost or out-of-position helicopter can't hold the apron.
function apronTurn(world, i, u) {
  const { s } = world
  const priority = s.bases[i].priorityArrival
  if (priority?.until > s.t) return priority.id === u.id
  let first
  for (const v of s.units) {
    const m = v.lift
    if (m?.waitSince == null || v.dead || v.mode !== 'liftCruise') continue
    if ((m.leg === 0 ? m.from : m.base) !== i || dist(v, apron(i)) >= heliApproach(m)) continue
    if (!world.operable(i, null, m.rescue && i === m.base)) continue
    if (!first || m.waitSince < first.lift.waitSince) first = v
  }
  return !first || first === u
}

function finishLift(s, u) {
  delete u.lift
  u.mode = 'parked'
  u.h = u.heli ? 0 : -Math.PI / 2
  u.v = u.bank = 0
  u.readyAt = s.t + 12
}

function apronRoute(u, i, home = false) {
  const p = apron(i),
    s = slotPos(u)
  const path = [
    wp(s),
    [s.x, layout[i].strips[s.s].lane, 0, 4],
    ...apronLinks(i, layout[i].strips[s.s]),
    wp(p),
  ]
  if (home) path.reverse()
  if (u.heli) return [[u.x, u.z, 6, 3], [(home ? s : p).x, (home ? s : p).z, 6, 7], wp(home ? s : p, 3)]
  return taxiPath(u, path.slice(1))
}
function apronLinks(i, strip) {
  return connector(i, strip.lane)
}
const wp = (p, v = 5) => [p.x, p.z, 0, v]
const distanceTime = (a, b, heli) => dist(fields[a], fields[b]) / (heli ? 76 : 110) + (heli ? 14 : 64)
export class Airlift {
  operable(i, k, rescue = false) {
    if (this.s.bases[i].occupied && !rescue) return false
    return this.s.sites.some(
      (p) => p.base === i && p.kind === 'strip' && (k == null || k === p.strip) && p.hp > 0,
    )
  }
  canReceive(i, type) {
    return this.operable(i, null, true) || (type === 'plane' && !!landingSite(this.s, i))
  }
  carrier(base, from, type) {
    return this.s.units
      .filter(
        (u) =>
          !u.enemy &&
          !u.dead &&
          !u.escort &&
          u.hp >= 65 &&
          u.fuel > u.tank * 0.42 &&
          canLaunch(u) &&
          carrierType(u) === type &&
          u.readyAt <= this.s.t &&
          this.operable(u.base),
      )
      .sort(
        (a, b) =>
          Number(b.base === base) - Number(a.base === base) || dist(a, fields[from]) - dist(b, fields[from]),
      )[0]
  }
  // Visiting transports reserve no permanent stand. The manifest alone owns
  // destination slots. Both the visitor and its cargo remain in transit.
  externalLift(o, type, entry, at, escort) {
    const s = this.s,
      start = nodes[entry],
      target = fields[o.base]
    const heli = type === 'heli'
    const u = this.make(o.base, 'air', 0, heli ? 'uh60' : 'c17')
    o.transport = u.id
    o.via = type
    const companions = s.units.filter(
      (v) =>
        v.lift?.batch === o.batch && v.base === o.base && !v.dead && v.heli === heli && v.entry === entry,
    )
    const gate = { ...start }
    const side = Math.abs(start.x) === X ? 'z' : 'x'
    const limit = side === 'z' ? Z : X
    gate[side] = clamp(gate[side] + 60 + (o.id % 10) * 13, 19 - limit, limit - 19)
    Object.assign(u, gate, {
      at,
      mode: 'waiting',
      external: true,
      escort: o.id,
      entry,
      gate,
      lift: {
        id: o.id,
        from: -1,
        base: o.base,
        leg: 1,
        at: -1,
        rescue: true,
        visitor: true,
        batch: o.batch,
        leader: companions[0]?.id,
        position: companions.length,
      },
      y: heli ? 10 : 22,
      h: Math.atan2(target.z - gate.z, target.x - gate.x),
      v: 18,
      task: '外部空运',
    })
    if (escort)
      for (const sign of [-1, 1]) {
        const a = this.make(o.base, 'air', 0, 'f15')
        const g = { ...gate, [side]: gate[side] + sign * 19 }
        Object.assign(a, g, {
          at: at + 0.6,
          mode: 'waiting',
          external: true,
          escort: o.id,
          screen: u.id,
          rank: sign,
          gate: g,
          entry,
          y: 26 + sign * 3,
          v: 18,
          h: u.h,
          task: '运输护航',
        })
      }
    return u
  }
  screenFlight(u, dt) {
    const t = this.byId.get(u.screen) || this.s.units.find((v) => v.id === u.screen)
    if (!t || t.dead || t.lift?.leg === 2 || u.fuel < u.tank * 0.3) u.aidExit = true
    if (u.aidExit) {
      u.task = '护航返程'
      fly(u, u.gate, 26 + u.rank * 3, 19, dt, true)
      if (dist(u, u.gate) < 3) u.gone = true
    } else {
      const p = circle(t, t.h + u.rank * 1.85, 26)
      const dx = p.x - u.x + Math.cos(t.h) * t.v,
        dz = p.z - u.z + Math.sin(t.h) * t.v
      fly(
        u,
        point(u.x + dx, u.z + dz),
        26 + u.rank * 3,
        Math.max(14, Math.min(120, Math.hypot(dx, dz))),
        dt,
        false,
        true,
      )
    }
  }
  startLift(o, plane) {
    const { base, from, id } = o
    o.transport = plane.id
    o.via = carrierType(plane)
    plane.lift = { id, from, base, rescue: !!o.rescue, leg: plane.base === from ? 1 : 0, at: plane.base }
    const field = this.s.bases[plane.base]
    // Empty helicopters can leave their own stand without using the cargo ramp.
    const directPickup = plane.heli && plane.lift.leg === 0
    if (!directPickup && !field.apron && apronTurn(this, plane.base, plane)) {
      field.apron = plane.id
      if (!plane.heli) plane.lift.mergeLane = layout[plane.base].strips[slotPos(plane).s].lane
    }
    plane.contact = plane.wing = plane.rank = 0
    plane.back = false
    plane.bank = 0
    plane.path = directPickup ? [[plane.x, plane.z, 8, 3]] : apronRoute(plane, plane.base)
    plane.mode = directPickup ? 'liftRoll' : plane.base === from ? 'loadTaxi' : 'liftTaxi'
    plane.task = plane.base === from ? '驶往装载区' : '前往接运'
    this.log(
      fields[plane.base].name + ' · ' + liftNames[o.via] + ' ' + plane.name + ' 接运 ' + o.total + ' 辆',
      'air',
      true,
    )
  }
  liftETA(u) {
    if (!u?.lift) return 0
    const { leg, from, base } = u.lift
    if (u.lift.diversion || (!u.heli && !this.operable(base, null, true))) {
      const p = u.lift.diversion || landingSite(this.s, base)
      if (!p || !this.s.health[p.section]) return Infinity
      return Math.ceil(
        dist(u, p) / 110 +
          (u.mode === 'unloading' ? 4 : 24) +
          p.distance / (12 * roadFactor(this.s.health[p.section])) +
          (leg === 0 ? distanceTime(from, base, false) : 0),
      )
    }
    if (leg < 2 && (!this.operable(base, null, u.lift.rescue) || (from >= 0 && !this.operable(from))))
      return Infinity
    if (leg === 2) return Math.max(1, Math.ceil((u.nextLoad || 0) - this.s.t) + 4)
    const destination = leg === 0 ? from : base
    return Math.ceil(
      dist(u, fields[destination]) / (u.heli ? 76 : 110) +
        (u.heli ? 8 : 32) +
        (leg === 0 ? distanceTime(from, base, u.heli) + 8 : 0) +
        5,
    )
  }
  divertLift(u, dt) {
    const { s } = this,
      m = u.lift
    if (!m.diversion) {
      // Re-evaluate occupied stretches on the approach, not on every cruise tick.
      if (!m.review || s.t >= m.review || (m.alternate && !s.health[m.alternate.section])) {
        m.alternate = landingSite(s, m.base, true)
        m.review = s.t + 3
      }
      const site = m.alternate
      if (!site) {
        u.task = '等待可用公路或跑道'
        fly(u, circle(fields[m.base], s.t * 0.09, 190, u.id), 20 + (u.id % 6) * 3, 16, dt)
        return
      }
      const join = roadPoint(site, -190)
      u.task = '转往备用公路'
      if (dist(u, join) > 48 || !clearLandingZone(s, site, u)) {
        fly(u, join, 15 + (u.id % 6) * 2, 15, dt)
        return
      }
      m.diversion = site
      this.streets.reserved.push(u)
      delete m.alternate
      u.mode = 'liftFinal'
      u.task = '公路迫降'
      approach(u, { ...roadPoint(site, -34), w: 37 }, Math.atan2(site.dz, site.dx))
      this.log(u.name + ' · ' + sections[site.section].name + ' 迫降', 'warn')
      return
    }
    const p = m.diversion
    if (u.mode === 'liftFinal') {
      if (u.y > 0 && (!s.health[p.section] || this.operable(m.base, null, true))) {
        delete m.diversion
        u.mode = 'liftCruise'
        u.path = []
        u.task = '复飞改降'
        return
      }
      if (!along(u, dt)) return
      u.v = 0
      u.mode = 'unloading'
      u.task = '公路卸载'
      u.nextLoad = s.t + 2
    } else if (u.mode === 'unloading') {
      if (s.t < u.nextLoad) return
      const g = s.units.find((v) => !v.dead && v.carrier === u.id)
      if (g) {
        // Exit via the rear ramp and drive the remaining distance on the
        // actual road. The parking reservation and order remain live.
        const rear = roadPoint(p, -5)
        if (this.streets.neighbors(rear).some((v) => v !== g && dist(v, rear) < 4)) return
        Object.assign(g, rear)
        delete g.carrier
        this.depart(g)
        const r = roads[p.road]
        setRoad(g, p.dir > 0 ? r.b : r.a, m.base)
        Object.assign(g, { road: r.i, s: p.s - p.dir * 5, dir: -p.dir, h: Math.atan2(-p.dz, -p.dx) })
        this.streets.register(g)
        u.nextLoad = s.t + 1.6
        return
      }
      m.leg = 2
      u.mode = 'liftRoll'
      u.task = '公路起飞'
      u.path = [wp(roadPoint(p, 53), 15), [p.x + p.dx * 97, p.z + p.dz * 97, 13, 18]]
    } else if (u.mode === 'liftRoll') {
      if (!u.y) {
        // A grounded carrier keeps its own collision hull, but releases
        // the long approach so repair crews and passing traffic can get by.
        if (!s.health[p.section] || (m.awaitRepair && !clearLandingZone(s, p, u))) {
          m.awaitRepair = true
          u.v = 0
          u.task = s.health[p.section] ? '等待公路净空' : '等待公路抢修'
          return
        }
        if (m.awaitRepair) {
          delete m.awaitRepair
          this.streets.reserved.push(u)
        }
      }
      u.task = '公路起飞'
      if (!along(u, dt)) return
      delete m.diversion
      u.mode = 'liftCruise'
    }
  }
  moveCargo(g, dt) {
    const u = this.byId.get(g.carrier)
    if (!u || u.dead) return
    if (g.mode === 'boarding') {
      if (u.lift?.leg !== 1 || u.lift?.at !== g.base || this.s.bases[g.base].apron !== u.id) return
      const a = apron(g.base)
      if (move(g, point(a.x + (g.base ? 10 : 4), a.z + 5 + g.rank * 4), 5, dt)) g.mode = 'loading'
    } else if (
      g.mode === 'loading' &&
      u.mode === 'loading' &&
      this.s.t >= u.nextLoad &&
      this.operable(g.base)
    ) {
      if (this.s.units.some((v) => v.carrier === u.id && !v.dead && v.rank < g.rank && v.mode !== 'cargo'))
        return
      if (move(g, u, 3.5, dt)) {
        g.mode = 'cargo'
        u.nextLoad = this.s.t + 1
      }
    } else if (g.mode === 'cargo') {
      g.x = u.x
      g.y = u.y
      g.z = u.z
      g.h = u.h
    }
  }
  moveLift(u, dt) {
    const { s } = this,
      m = u.lift
    if (
      m.diversion ||
      (u.mode === 'liftCruise' && m.leg === 1 && !u.heli && !this.operable(m.base, null, true))
    ) {
      u.bank *= Math.exp(-dt * 2)
      return this.divertLift(u, dt)
    }
    if (m.visitor && m.leg === 2 && u.mode === 'liftCruise') {
      u.task = '外部运输返程'
      fly(u, u.gate, u.heli ? 11 : 21, 18, dt, true)
      if (dist(u, u.gate) < 3) u.gone = true
      return
    }
    const claim = (i) => {
      const b = s.bases[i]
      const owner = this.byId.get(b.apron)
      if (owner && !owner.dead && owner.lift) return owner === u
      if (!u.heli && this.traffic.some((v) => v.base === i && crossingAprons(v))) return false
      if (!apronTurn(this, i, u)) return false
      b.apron = u.id
      return true
    }
    // Outbound cargo taxis east against the normal westbound flow.
    // Drain its lane before leaving the stand. Unrelated strips remain open.
    if (!u.heli && m.at === u.base && !m.started && (u.mode === 'loadTaxi' || u.mode === 'liftTaxi')) {
      const lane = layout[u.base].strips[slotPos(u).s].lane
      if (!claim(m.at)) {
        u.task = '等待装卸区'
        return
      }
      m.mergeLane = lane
      if (
        s.units.some(
          (v) =>
            !v.dead &&
            v !== u &&
            v.base === u.base &&
            !v.heli &&
            ['taxiIn', 'approach', 'taxi', 'roll', 'toHangar', 'fromHangar'].includes(v.mode) &&
            layout[v.base].strips[slotPos(v).s]?.lane === lane,
        )
      ) {
        u.task = '等待滑行道'
        return
      }
      u.task = m.leg === 0 ? '前往接运' : '驶往装载区'
      m.started = true
    }
    // Queue on the stand or in the air, never at the unloading point.
    if (
      m.at >= 0 &&
      ['loadTaxi', 'liftTaxi', 'loading', 'unloading', 'liftPark'].includes(u.mode) &&
      !claim(m.at)
    ) {
      u.task = '等待装卸区'
      return
    }
    const target = [m.from, m.base, u.base][m.leg]
    const pad = apron(target)
    const travel = ['前往接运', '空运途中', '运输返航'][m.leg]
    u.bank *= Math.exp(-dt * 2)
    const usable = (i, k) => this.operable(i, k, m.rescue && i === m.base)
    const reserve = (i) => {
      if (!usable(i)) return false
      if (u.mode === 'liftCruise' && !claim(i)) return false
      if (u.heli) return true
      const b = s.bases[i]
      // A carrier leaving the stand joins from the east, upstream of returning
      // aircraft. Reserve the shared lane, not just one of the two strips.
      const arriving = u.mode === 'liftCruise'
      // Queue a single lane for an approaching rescue or a loaded departure.
      // The lease expires if the crew diverts, is lost, or stops renewing it.
      const priority = m.rescue && !m.visitor
      const hold = b.airliftSlot
      if (!hold || hold.id === u.id || hold.until <= s.t || (priority && !hold.priority)) {
        const lane = layout[i].strips.find((_, idx) => usable(i, idx))?.lane
        b.airliftSlot = { id: u.id, lane, until: s.t + 3, priority }
      } else if (arriving) {
        delete b.apron
        return false
      }
      const k = layout[i].strips.findIndex((strip, idx) => {
        if (!usable(i, idx) || !runwayAvailable(this, i, idx, arriving)) return false
        if (arriving) {
          // An eastbound transport must not turn into a westbound
          // arrival still clearing the same junction.
          return !this.traffic.some(
            (v) =>
              v !== u &&
              !v.dead &&
              !v.heli &&
              v.base === i &&
              (v.mode === 'approach' || v.mode === 'taxiIn') &&
              layout[i].strips[v.strip]?.lane === strip.lane &&
              (v.mode === 'approach' || v.x > strip.x + strip.w - 10),
          )
        }
        return !s.units.some(
          (v) =>
            v !== u &&
            !v.dead &&
            !v.heli &&
            v.base === i &&
            ['taxi', 'taxiIn', 'approach', 'roll'].includes(v.mode) &&
            layout[i].strips[slotPos(v).s].lane === strip.lane,
        )
      })
      if (k < 0) {
        if (arriving) delete b.apron
        return false
      }
      delete b.airliftSlot
      m.mergeLane = layout[i].strips[k].lane
      u.liftStripBase = i
      bookRunway(this, u, i, k, arriving)
      return true
    }
    // North apron traffic continues south on the east connector for up to
    // another minute. Keep the ramp, but release the lane once both aircraft
    // can pass the runway exit, even if the carrier stops farther downstream.
    if (
      layout[m.at]?.strips.length > 1 &&
      m.started &&
      m.mergeLane != null &&
      (u.mode === 'loadTaxi' || u.mode === 'liftTaxi')
    ) {
      const strip = layout[m.at].strips.find((r) => r.lane === m.mergeLane)
      if (strip && strip.z < fields[m.at].z && u.z > strip.z + taxiRadius(u) + maxTaxiRadius + 1) {
        if (u.mode === 'loadTaxi' && u.strip >= 0) release(this, u)
        delete m.mergeLane
      }
    }
    if (u.mode === 'liftTaxi') {
      if (!along(u, dt)) return
      if (!reserve(m.at)) {
        u.task = '等待起飞'
        return
      }
      const strip = layout[m.at].strips[u.strip]
      u.path = u.heli
        ? [[u.x, u.z, 8, 3]]
        : taxiPath(u, [
            ...apronLinks(m.at, strip).reverse(),
            [strip.x - strip.w, strip.lane, 0, 6],
            [strip.x - strip.w, strip.z, 0, 4],
            [strip.x + 9, strip.z, 0, 14],
            [strip.x + strip.w + 18, strip.z, 14, 18],
          ])
      u.mode = 'liftRoll'
      u.task = '运输起飞'
    } else if (u.mode === 'liftRoll') {
      if (!u.y && !usable(m.at, u.heli ? null : u.strip)) {
        u.task = '等待跑道抢修'
        return
      }
      if (!u.heli && u.path.length <= 2) openThreshold(this, u)
      if (!along(u, dt)) return
      release(this, u)
      delete m.mergeLane
      if (s.bases[m.at]?.apron === u.id) delete s.bases[m.at].apron
      u.mode = 'liftCruise'
    } else if (u.mode === 'liftCruise') {
      // Visitors have already turned for their gate. Empty resident helicopters
      // land at their reserved stand, even while a transport occupies the ramp.
      const directHome = u.heli && m.leg === 2
      const hold = directHome ? slotPos(u) : point(pad.x - (u.heli ? 0 : 110), pad.z)
      // A common flight leader and stable slots until the approach split.
      const leader = m.leader && this.byId.get(m.leader)
      if (
        leader &&
        !leader.dead &&
        leader.mode === 'liftCruise' &&
        leader.lift?.leg === 1 &&
        dist(leader, hold) > 750
      ) {
        const side = m.position % 2 ? 1 : -1
        const goal = circle(leader, leader.h + side * 2.5, 36 * Math.ceil(m.position / 2))
        const ahead = circle(goal, leader.h, leader.v * 0.5)
        const correction = (goal.x - u.x) * Math.cos(leader.h) + (goal.z - u.z) * Math.sin(leader.h)
        fly(
          u,
          ahead,
          leader.y + side * 3,
          Math.max(16, leader.v + Math.max(-12, Math.min(16, correction * 0.32))),
          dt,
          false,
          true,
        )
        return
      }
      const near = dist(u, hold) < (directHome ? 13 : u.heli ? heliApproach(m) : 68)
      // Protect a recovery flight's landing slot before another, slower
      // unloading cycle can start. Finish any operation already on the apron.
      if (m.rescue && !m.visitor && m.leg === 1 && dist(u, hold) < (u.heli ? 4200 : 5800)) {
        const b = s.bases[target]
        b.priorityArrival = { id: u.id, until: s.t + 4 }
      }
      if (near && u.heli && !directHome) m.waitSince ??= s.t
      if (near && (directHome ? usable(target) : reserve(target))) {
        delete m.waitSince
        if (u.heli) {
          if (directHome) m.toStand = true
          u.path = [
            [hold.x, hold.z, 7, 8],
            [hold.x, hold.z, 0, 2.5],
          ]
        } else approach(u, layout[target].strips[u.strip])
        u.mode = 'liftFinal'
        u.task = '运输降落'
        return
      }
      u.task = travel
      if (near) {
        if (!usable(target)) u.task = s.bases[target].occupied ? '等待基地恢复' : '等待跑道抢修'
        else u.task = u.heli ? '盘旋等待装卸区' : '盘旋等待跑道'
      }
      const layer = u.id % 7
      fly(
        u,
        near ? circle(hold, s.t * 0.35, u.heli ? 14 : 42, u.id) : hold,
        (u.heli ? 9 : 16) + layer * 2.5,
        u.heli ? 9 : 16,
        dt,
      )
    } else if (u.mode === 'liftFinal') {
      if (!usable(target, u.heli ? null : u.strip)) {
        u.task = '等待跑道抢修'
        if (u.y > 0) {
          release(this, u)
          if (s.bases[target].apron === u.id) delete s.bases[target].apron
          u.mode = 'liftCruise'
        }
        return
      }
      if (!u.heli && u.y < 0.01) openThreshold(this, u)
      if (!u.heli && mustYieldExit(this, u)) return
      if (!along(u, dt)) return
      if (m.toStand) return finishLift(s, u)
      m.at = target
      m.started = true
      const strip = layout[target].strips[u.strip]
      if (u.heli) u.path = []
      else {
        // At an outpost the cargo ramp is directly south of the exit.
        // Going north to the parallel taxiway first causes a U-turn
        // across the runway in front of the next aircraft.
        const x = strip.paired ? strip.x + layout[target].strips[0].w : strip.x + strip.w - 2
        const links = apronLinks(target, strip)
        u.path = taxiPath(u, [
          [x, strip.z, 0, 3],
          ...(x === strip.connector ? links.slice(1) : [[x, strip.lane, 0, 4], ...links]),
          wp(pad),
        ])
      }
      u.mode = 'loadTaxi'
    } else if (u.mode === 'loadTaxi') {
      if (u.path.length < 3) release(this, u)
      if (!along(u, dt)) return
      release(this, u)
      delete m.mergeLane
      u.v = 0
      if (m.leg === 0 || (m.at === m.from && m.leg === 1)) {
        m.leg = 1
        u.mode = 'loading'
        delete m.mergeLane
        u.task = '装载车辆'
      } else if (m.leg === 1) {
        m.leg = 2
        u.mode = 'unloading'
        u.task = '卸载车辆'
      } else u.mode = 'liftPark'
      u.nextLoad = s.t + 2
    } else if (u.mode === 'loading' || u.mode === 'unloading') {
      const loading = u.mode === 'loading'
      const cargo = s.units.filter((g) => g.carrier === u.id && !g.dead)
      if (!usable(m.at)) {
        u.task = '等待跑道抢修'
        return
      }
      u.task = loading ? '装载车辆' : '卸载车辆'
      if (s.t < u.nextLoad) return
      if (loading && cargo.some((g) => g.mode !== 'cargo')) return
      if (!loading && cargo.length) {
        const g = cargo[0]
        if (this.streets && !this.streets.admit(g)) return
        delete g.carrier
        this.depart(g)
        g.mode = 'parking'
        g.y = 0
        this.deliver(g)
        u.nextLoad = s.t + 1.6
        return
      }
      if (loading && !cargo.length) m.leg = 2
      u.mode = !m.visitor && m.leg === 2 && m.at === u.base ? 'liftPark' : 'liftTaxi'
      u.path = []
      u.task = m.leg === 2 ? '运输返航' : '准备起运'
    } else if (u.mode === 'liftPark') {
      if (!u.path?.length) u.path = apronRoute(u, u.base, true)
      if (!along(u, dt)) return
      if (s.bases[m.at].apron === u.id) delete s.bases[m.at].apron
      finishLift(s, u)
    }
  }
  cancelLift(u) {
    for (const b of this.s.bases) if (b.apron === u.id) delete b.apron
    for (const g of this.s.units.filter((g) => g.carrier === u.id && !g.dead)) {
      delete g.carrier
      if (g.mode === 'cargo') this.loss(g)
      else {
        const order = this.s.orders.find((o) => o.id === g.order)
        order.cancelled = (order.cancelled || 0) + 1
        g.mode = 'parking'
        delete g.dest
        delete g.nextSlot
        this.deliver(g, true)
      }
    }
    delete u.lift
  }
}
