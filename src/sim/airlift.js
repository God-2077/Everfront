import { fields, layout, point, dist } from './map.js'
import {
  approachBusy,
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
} from './motion.js'

// Transports are normal roster aircraft. A lift reserves a vehicle's original
// slot until boarding and its receiving slot until it is unloaded.
export const carrierType = (u) =>
  ['c130', 'c17'].includes(u.role) ? 'plane' : ['uh60', 'uh1'].includes(u.role) ? 'heli' : null
export const liftNames = { plane: '运输机', heli: '运输直升机' }
const apron = (i) => point(fields[i].x + (i ? 36 : 63), fields[i].z + (i ? 14 : 37))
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
  const x = fields[i].x + (i ? 44 : 78)
  return [
    [x, strip.lane, 0, 6],
    [x, apron(i).z, 0, 5],
  ]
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
  carrier(base, from, type) {
    return this.s.units
      .filter(
        (u) =>
          !u.enemy &&
          !u.dead &&
          canLaunch(u) &&
          carrierType(u) === type &&
          u.readyAt <= this.s.t &&
          (u.base === from || this.operable(u.base)),
      )
      .sort(
        (a, b) =>
          Number(b.base === base) - Number(a.base === base) || dist(a, fields[from]) - dist(b, fields[from]),
      )[0]
  }
  startLift(o, plane) {
    const { base, from, id } = o
    o.transport = plane.id
    o.via = carrierType(plane)
    plane.lift = { id, from, base, rescue: !!o.rescue, leg: plane.base === from ? 1 : 0, at: plane.base }
    plane.contact = plane.wing = plane.rank = 0
    plane.back = false
    plane.bank = 0
    plane.path = apronRoute(plane, plane.base)
    plane.mode = plane.base === from ? 'loadTaxi' : 'liftTaxi'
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
    if (leg < 2 && (!this.operable(base, null, u.lift.rescue) || !this.operable(from))) return Infinity
    if (leg === 2) return Math.max(1, Math.ceil((u.nextLoad || 0) - this.s.t) + 4)
    const destination = leg === 0 ? from : base
    return Math.ceil(
      dist(u, fields[destination]) / (u.heli ? 76 : 110) +
        (u.heli ? 8 : 32) +
        (leg === 0 ? distanceTime(from, base, u.heli) + 8 : 0) +
        5,
    )
  }
  moveCargo(g, dt) {
    const u = this.byId.get(g.carrier)
    if (!u || u.dead) return
    if (g.mode === 'boarding') {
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
    const target = [m.from, m.base, u.base][m.leg]
    const pad = apron(target)
    const travel = ['前往接运', '空运途中', '运输返航'][m.leg]
    u.bank *= Math.exp(-dt * 2)
    const usable = (i, k) => this.operable(i, k, m.rescue && i === m.base)
    const reserve = (i) => {
      if (!usable(i)) return false
      if (u.heli) return true
      const b = s.bases[i]
      b.arrivals ??= {}
      const k = layout[i].strips.findIndex(
        (_, idx) => !b.taken[idx] && !(b.arrivals[idx] > s.t) && usable(i, idx),
      )
      if (k < 0 || (u.mode === 'liftCruise' && approachBusy(this, i, k))) return false
      u.strip = k
      u.liftStripBase = i
      if (u.mode === 'liftCruise') b.arrivals[k] = s.t + 6
      b.taken[k] = u.id
      return true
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
      u.mode = 'liftCruise'
    } else if (u.mode === 'liftCruise') {
      const hold = point(pad.x - (u.heli ? 0 : 110), pad.z)
      const near = dist(u, hold) < (u.heli ? 22 : 68)
      if (near && reserve(target)) {
        if (u.heli)
          u.path = [
            [pad.x, pad.z, 7, 8],
            [pad.x, pad.z, 0, 2.5],
          ]
        else approach(u, layout[target].strips[u.strip])
        u.mode = 'liftFinal'
        u.task = '运输降落'
        return
      }
      u.task = near ? '盘旋等待跑道' : travel
      fly(u, near ? circle(hold, s.t * 0.35, u.heli ? 14 : 42) : hold, u.heli ? 9 : 16, u.heli ? 9 : 16, dt)
    } else if (u.mode === 'liftFinal') {
      if (!usable(target, u.heli ? null : u.strip)) {
        u.task = '等待跑道抢修'
        if (u.y > 0) {
          release(this, u)
          u.mode = 'liftCruise'
        }
        return
      }
      if (!u.heli && u.y < 0.01) openThreshold(this, u)
      if (!along(u, dt)) return
      m.at = target
      const strip = layout[target].strips[u.strip]
      u.path = u.heli
        ? []
        : taxiPath(u, [
            [strip.x + strip.w - 2, strip.z, 0, 3],
            [strip.x + strip.w - 2, strip.lane, 0, 4],
            ...apronLinks(target, strip),
            wp(pad),
          ])
      u.mode = 'loadTaxi'
    } else if (u.mode === 'loadTaxi') {
      if (u.path.length < 3) release(this, u)
      if (!along(u, dt)) return
      release(this, u)
      u.v = 0
      if (m.leg === 0 || (m.at === m.from && m.leg === 1)) {
        m.leg = 1
        u.mode = 'loading'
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
      u.mode = m.leg === 2 && m.at === u.base ? 'liftPark' : 'liftTaxi'
      u.path = []
      u.task = m.leg === 2 ? '运输返航' : '准备起运'
    } else if (u.mode === 'liftPark') {
      if (!u.path?.length) u.path = apronRoute(u, u.base, true)
      if (!along(u, dt)) return
      delete u.lift
      u.mode = 'parked'
      u.h = u.heli ? 0 : -Math.PI / 2
      u.v = 0
      u.readyAt = s.t + 12
    }
  }
  cancelLift(u) {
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
