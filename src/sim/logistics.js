import { regionalPlan, request, exportable } from './regional.js'
import { dropService } from './support.js'
import { outOfService } from './stores.js'
import { releaseMember } from './formations.js'
import { Airlift, carrierType } from './airlift.js'
import {
  groundPace,
  fields,
  layout,
  labels,
  roads,
  sections,
  nodes,
  route,
  dist,
  defensePostRole,
} from './map.js'
import { canLaunch, setRoad, release, slotPos } from './motion.js'
import { taxiRadius } from './streets.js'
export const defenseVehicle = (u) => u.role === 'shield' || u.role === 'flak'
const origin = (kind) => (kind === 'ground' ? 'pads' : 'stands')
// A newly assigned heavy should be able to turn even with both adjacent
// stands occupied. Keep narrow stands available to incoming fighters.
function arrivalSlot(base, slots, aircraft) {
  const radius = taxiRadius(aircraft)
  if (radius < 2) return slots[0]
  const stands = layout[base].stands
  return (
    slots.find((k) => stands.every((p, j) => j === k || p.heli || dist(p, stands[k]) >= radius + 3.2)) ??
    slots[0]
  )
}
export const readyUnit = (u, base, kind) =>
  !u.staff &&
  !u.manual &&
  !outOfService(u) &&
  u.base === base &&
  u.kind === kind &&
  !u.enemy &&
  !u.order &&
  !u.dead &&
  (kind === 'ground' ? u.mode === 'idle' : canLaunch(u) && !u.heli)
const roadPoint = (p, v = 7) => [p.x, p.z, 0, v]
// A borrowed crew can reach the road from either end. Include long inter-base
// links in the cost, and only take the direct cross-country leg when quicker.
function workRoute(base, job, access, health) {
  const dest = job.center || job
  const path = [roadPoint(nodes[base])]
  const road = roads[job.road]
  const price = (i) =>
    route(base, i, health).length +
    (road ? (i === road.a ? job.mid : road.length - job.mid) : dist(nodes[i], dest))
  const via = access.reduce((a, b) => (price(a) <= price(b) ? a : b))
  if (via !== base && dist(nodes[base], dest) / groundPace.cross < price(via) / groundPace.road) {
    path.push([dest.x, dest.z + 2, 0, groundPace.cross])
    return path
  }
  let node = base
  while (node !== via) {
    const link = roads[route(node, via, health).road]
    const points = node === link.a ? link.pts : [...link.pts].reverse()
    for (const p of points.slice(1)) path.push(roadPoint(p, groundPace.road))
    node = node === link.a ? link.b : link.a
  }
  if (road) {
    const reverse = via === road.b
    const bends = road.pts
      .slice(1, -1)
      .filter((p, j) => (reverse ? road.lengths[j] > job.mid : road.lengths[j] < job.mid))
    if (reverse) bends.reverse()
    for (const p of bends) path.push(roadPoint(p, groundPace.road))
  }
  path.push([dest.x, dest.z + (road ? 1.6 : 7), 0, road ? groundPace.road : groundPace.cross])
  return path
}

export class Logistics extends Airlift {
  assigned(base, kind) {
    return this.s.units.filter(
      (u) => !u.staff && !u.escort && !u.enemy && !u.dead && u.kind === kind && u.base === base,
    )
  }
  available(base, kind) {
    return this.s.units
      .filter(
        (u) =>
          readyUnit(u, base, kind) &&
          (u.role !== 'engineer' || !this.s.sites.some((p) => p.base === base && p.hp < 100)),
      )
      .sort(
        (a, b) =>
          Number(b.reserve) - Number(a.reserve) ||
          Number(a.role === 'engineer') - Number(b.role === 'engineer'),
      )
  }
  vacant(base, kind, heli = false) {
    const held = new Set(this.assigned(base, kind).map((u) => u.slot))
    // A unit owns its original parking until it departs. Its destination is
    // reserved as soon as the transfer is agreed, without creating a copy.
    for (const u of this.s.units) if (!u.dead && u.kind === kind && u.dest === base) held.add(u.nextSlot)
    return layout[base][origin(kind)].flatMap((p, i) => (held.has(i) || !!p.heli !== heli ? [] : [i]))
  }
  room(base, kind, emergency = false) {
    if (!emergency && this.s.orders.some((o) => o.base === base && o.kind === kind)) return 0
    return this.vacant(base, kind).length + (kind === 'air' ? this.vacant(base, kind, true).length : 0)
  }
  // A busy entrance is a brief delay. A fixed distance penalty used to
  // turn that wait into a cross-map detour after the road speed changed.
  entranceDelay(entry) {
    let wait = 0
    for (const r of this.s.raids)
      if (!r.leave && r.entry === entry) wait = Math.max(wait, r.start + 42 - this.s.t)
    return wait
  }
  entrance(base, kind) {
    const { s } = this
    const available = fields.map((b, i) => {
      const start = b.entry
      const length = kind === 'air' ? dist(nodes[start], fields[base]) : route(start, base, s.health).length
      const wait = this.entranceDelay(start)
      const cost = kind === 'ground' ? wait * groundPace.road : wait > 0 ? 18000 : 0
      return length + cost + (i === base ? 0 : 45)
    })
    const shortest = Math.min(...available)
    return Number.isFinite(shortest) ? fields[available.indexOf(shortest)].entry : fields[base].entry
  }
  eta(base, kind) {
    const b = fields[base],
      start = this.entrance(base, kind)
    return Math.ceil(
      kind === 'air'
        ? (dist(nodes[start], b) - 82) / 110 + 4
        : this.entranceDelay(start) + route(start, base, this.s.health).length / groundPace.road,
    )
  }
  // Move existing crews. Keep at least one engineer with the lending base.
  requestEngineers(base) {
    const { s } = this
    if (
      !this.vacant(base, 'ground').length ||
      s.units.some(
        (u) =>
          !u.dead &&
          !u.enemy &&
          u.order &&
          u.role === 'engineer' &&
          (u.dest ?? u.base) === base &&
          (!u.carrier || this.canReceive(base, carrierType(this.byId.get(u.carrier) || {}))),
      )
    )
      return
    const damage = s.sites.filter((p) => p.base === base && p.hp < 100).length
    const staff = this.assigned(base, 'ground').filter(
      (g) => g.role === 'engineer' && !g.order && g.dest == null,
    )
    if (!damage || staff.length >= 2 || (staff.length && damage < 3)) return
    const choices = []
    for (const [from, b] of s.bases.entries()) {
      if (from === base || b.occupied || b.threat || b.level >= 4) continue
      const crew = this.available(from, 'ground').filter((v) => v.role === 'engineer')
      const surplus = crew.length - (from ? 1 : 3)
      if (surplus < 1) continue
      const plane =
        !s.recall &&
        s.settings.autoFlight &&
        this.operable(from) &&
        this.assigned(from, 'air')
          .filter(
            (u) =>
              canLaunch(u) &&
              u.readyAt <= s.t &&
              u.fuel > u.tank * 0.45 &&
              carrierType(u) &&
              this.canReceive(base, carrierType(u)),
          )
          .sort((a, b) => Number(a.heli) - Number(b.heli))[0]
      choices.push({
        from,
        plane,
        n: Math.min(2 - staff.length, surplus),
        eta: plane ? dist(fields[base], fields[from]) / (plane.heli ? 76 : 110) : this.travel(from, base),
      })
    }
    const best = choices.sort(
      (a, b) => Number(!!b.plane) - Number(!!a.plane) || b.n - a.n || a.eta - b.eta,
    )[0]
    if (best)
      return this.sendBatch(
        base,
        'ground',
        best.n,
        best.from,
        true,
        best.plane ? carrierType(best.plane) : 'road',
        best.plane || true,
      )
    if (
      !staff.length &&
      !s.units.some(
        (g) =>
          g.role === 'engineer' &&
          !g.dead &&
          !g.enemy &&
          !g.escort &&
          g.base === base &&
          g.external &&
          !g.carrier,
      )
    )
      return this.sendBatch(
        base,
        'ground',
        1,
        -1,
        true,
        !s.recall && s.settings.autoFlight && this.canReceive(base, 'plane') ? 'plane' : 'road',
        true,
      )
  }
  coordinate() {
    regionalPlan(this)
  }
  order(base, kind, amount, from = -1, auto = false, via = 'road', batch = null) {
    return request(this, base, kind, amount, from, auto, via, batch)
  }
  sendBatch(base, kind, amount, from = -1, auto = false, via = 'road', rescue = null, batch = null) {
    const { s } = this
    if (from === base || !fields[base] || !['ground', 'air'].includes(kind) || (from !== -1 && !fields[from]))
      return
    const lift = kind === 'ground' && ['plane', 'heli'].includes(via)
    const cross = kind === 'ground' && from >= 0 && via === 'cross'
    let plane = lift && from >= 0 && (rescue || this.carrier(base, from, via))
    if (lift && from >= 0 && !plane) return
    let n = Math.min(lift ? (via === 'heli' ? 2 : 3) : 24, Math.floor(amount), this.room(base, kind, true))
    const air = kind === 'air',
      external = from === -1
    const stock = external
      ? []
      : rescue
        ? this.available(from, kind).filter((u) => u.role === 'engineer')
        : exportable(this, from, kind)
    if (!external) n = Math.min(n, stock.length, this.vacant(base, kind).length)
    if (!n || n < 0) return
    const id = ++s.seq,
      b = fields[base],
      entry = this.entrance(base, kind)
    const gateBusy = s.units.filter(
      (u) => u.kind === 'air' && !u.dead && u.entry === entry && u.mode === 'waiting',
    )
    const releaseAt = air
      ? Math.max(s.t, ...gateBusy.map((u) => u.at + 1.25))
      : s.t + (external ? this.entranceDelay(entry) : 0)
    const o = { id, base, kind, from, auto, total: n, lost: 0, arrived: 0, created: s.t }
    o.batch = batch ?? id
    o.command = s.command ?? 0
    if (rescue) o.rescue = true
    s.orders.push(o)
    if (lift && external)
      plane = this.externalLift(
        o,
        via,
        entry,
        Math.max(s.t, ...gateBusy.map((u) => u.at + 2)),
        !!s.bases[base].threat && !s.units.some((u) => u.screen && !u.dead && u.base === base),
      )
    else if (lift) this.startLift(o, plane)
    if (cross) o.via = 'cross'
    const ground = s.units.filter(
      (u) =>
        !u.dead && !u.escort && !u.enemy && !u.staff && u.kind === 'ground' && (u.dest ?? u.base) === base,
    )
    // Include vehicles in transit when balancing incoming air defences.
    let guns = ground.filter((g) => g.role === 'flak').length
    let missiles = ground.filter((g) => g.role === 'shield').length
    const minimumDefenses = layout[base].posts + 1
    const booked = s.units.filter((u) => u.external && u.order && !u.dead && u.kind === kind).length
    const replacements = s.lost
      .filter((l) => l.kind === kind)
      .sort((a, b) => Number(b.base === base) - Number(a.base === base))
    for (let i = 0; i < n; i++) {
      const ticket = replacements[booked + i]
      const heli =
        air &&
        external &&
        ((ticket?.heli && this.vacant(base, kind, true).length) || !this.vacant(base, kind).length)
      const slots = this.vacant(base, kind, !!heli)
      if (external) {
        let role
        if (air) {
          role = heli ? 'uh60' : ticket && !ticket.heli ? ticket.role : ['f16', 'a10', 'f35'][i % 3]
          if (auto && !heli && ticket?.role !== 'e3' && s.bases[base].threat) role = ['f35', 'f15'][i % 2]
        } else if (
          rescue ||
          (i === 0 && (!ground.some((g) => g.role === 'engineer') || s.health[fields[base].access] === 0))
        ) {
          role = 'engineer'
        } else {
          const defense = guns < missiles ? 'flak' : 'shield'
          if (guns + missiles < minimumDefenses) role = defense
          else if (auto && s.bases[base].threat && i > 0) role = i % 2 ? 'guard' : defense
          else if (n === 1) role = ticket && !defenseVehicle(ticket) ? ticket.role : defense
          else role = ['truck', 'engineer', defense, defense][i % 4]
          if (role === 'flak') guns++
          if (role === 'shield') missiles++
        }
        const slot = air ? arrivalSlot(base, slots, { role }) : slots[0]
        const u = this.make(base, kind, slot, role)
        const start = nodes[entry]
        Object.assign(u, {
          ...start,
          mode: 'waiting',
          external: true,
          order: id,
          at: releaseAt + i * (air ? 0.5 : 0.15),
          rank: i,
          entry,
        })
        if (lift) Object.assign(u, { mode: 'cargo', carrier: plane.id, y: plane.y, x: plane.x, z: plane.z })
        if (air) {
          u.y = 14 + i
          u.h = Math.atan2(b.z - u.z, b.x - u.x)
          u.v = 17
        }
      } else {
        const u = stock[i]
        const slot = air ? arrivalSlot(base, slots, u) : slots[0]
        Object.assign(u, { dest: base, nextSlot: slot, order: id, rank: i, at: s.t + i * 1.25, back: false })
        u.mode = air ? 'queued' : lift ? 'boarding' : 'assemble'
        if (lift) u.carrier = plane.id
        u.detour = false
        u.cross = cross
      }
    }
    if (!air && external && !lift) {
      // A small delivery still has its own escort. Support vehicles turn round
      // at the gate and leave on the road, without joining the garrison.
      const roles = s.units.filter((u) => u.order === id).map((u) => u.role)
      for (const role of ['engineer', 'flak', 'truck']) {
        if (roles.includes(role) || (role === 'flak' && roles.includes('shield'))) continue
        const escort = this.make(base, kind, 0, role)
        Object.assign(escort, {
          ...nodes[entry],
          mode: 'waiting',
          escort: id,
          external: true,
          at: releaseAt + roles.length * 0.15,
          entry,
          rank: roles.length,
        })
        roles.push(role)
      }
    }
    this.log(
      (external ? (auto ? '自动请求' : '请求') + '外部增援 · ' : fields[from].name + ' 调往 ') +
        b.name +
        ' · ' +
        labels[kind] +
        ' × ' +
        n,
      'ok',
      true,
    )
    return id
  }
  depart(u) {
    if (u.dest == null) return
    u.base = u.dest
    u.slot = u.nextSlot
    delete u.dest
    delete u.nextSlot
    u.mode = 'inbound'
    u.reserve = false
  }
  deliver(u, dead = false) {
    if (!u.order) return
    const o = this.s.orders.find((o) => o.id === u.order)
    if (dead) o.lost++
    else {
      if (!u.external && o.from >= 0 && !o.auto) {
        const donor = this.s.bases[o.from],
          recipient = this.s.bases[o.base]
        donor.goal[u.kind] = Math.max(0, donor.goal[u.kind] - 1)
        recipient.goal[u.kind] = Math.min(layout[o.base][origin(u.kind)].length, recipient.goal[u.kind] + 1)
      }
      if (this.s.bases[o.base].occupied) this.s.bases[o.base].relief++
      if (u.external) {
        const losses = this.s.lost
        let j = losses.findIndex((l) => l.kind === u.kind && l.base === o.base)
        if (j < 0) j = losses.findIndex((l) => l.kind === u.kind)
        if (j >= 0) losses.splice(j, 1)
        this.s.arrived[u.kind]++
      }
      if (u.kind === 'ground') u.reserve = defenseVehicle(u) && u.slot >= layout[u.base].posts
      o.arrived++
    }
    u.external = false
    u.order = 0
    delete u.avoidUntil
    delete u.avoid
    delete u.resumeAfter
    delete u.lastVisit
    delete u.passSeen
    if (o.arrived + o.lost === o.total) {
      this.s.orders.splice(this.s.orders.indexOf(o), 1)
      this.log(
        fields[o.base].name +
          ' · ' +
          labels[o.kind] +
          (o.from < 0 ? '增援' : '调动') +
          (o.cancelled
            ? '中止 · ' + o.cancelled + ' 辆留驻原站'
            : o.arrived
              ? '已抵达 ' + o.arrived + ' / ' + o.total
              : '在途全损'),
        o.lost ? 'warn' : 'ok',
        true,
      )
    }
  }
  loss(u) {
    if (u.dead) return
    const { s } = this
    dropService(this, u)
    u.dead = true
    if (u.assignment) releaseMember(this, u)
    if (u.lift) this.cancelLift(u)
    release(this, u)
    if (!u.enemy && !u.external && !u.staff) {
      const { name, role, kind, base, heli } = u
      s.lost.push({ name, role, kind, base, heli })
      s.casualties[kind]++
    }
    if (u.external && (!u.escort || u.gate)) {
      s.transitLoss++
      s.nextConvoy = Math.min(s.nextConvoy || 0, s.t + 2)
    }
    this.log(
      u.name + (u.collision ? ' 撞机坠落' : u.order ? ' 途中损失' : u.kind === 'air' ? ' 被击落' : ' 已损毁'),
      u.enemy ? 'ok' : 'warn',
    )
    this.deliver(u, true)
    if (u.job) {
      delete s.jobs[u.job]
      u.job = null
    }
    u.mode = u.collision || u.y > 1 ? 'fall' : 'wreck'
    u.expires = s.t + 22
    u.dive = 0
    this.fx('hit', u)
  }
  damage(target, points = 55) {
    if (target.i !== undefined) {
      target = sections[target.i]
      const i = target.i
      if (!this.s.health[i]) return
      this.s.health[i]--
      this.fx('hit', target.center)
      this.log(target.name + (this.s.health[i] ? ' 道路受损 · 减速' : ' 道路重损 · 越野通行'), 'warn', true)
    } else if (target.kind === 'air' || target.kind === 'ground') {
      target.hp -= points
      if (target.hp <= 0) this.loss(target)
      else this.fx('spark', target)
    } else {
      target.hp = Math.max(0, target.hp - points)
      this.fx('hit', target)
      this.log(fields[target.base].name + ' · ' + target.name + (target.hp ? ' 受损' : ' 已停用'), 'warn')
    }
  }
  repair(u, dt) {
    const { s } = this,
      road = sections.find((r) => r.id === u.job),
      b = s.sites.find((p) => p.id === u.job)
    if (road) {
      u.work += dt
      if (u.work >= 10) {
        s.health[road.i]++
        u.work = 0
      }
      if (s.health[road.i] < 2) return
    } else {
      b.hp = Math.min(100, b.hp + dt * 4)
      if (b.hp < 100) return
    }
    this.log((road || b).name + ' 已修复', 'repair')
    delete s.jobs[u.job]
    u.job = null
    u.mode = 'return'
    u.path = u.homePath
    u.homePath = null
    // Let crews take the next job before the first step back to the depot.
    this.jobs()
  }
  jobs() {
    const { s } = this
    const priority = (t) =>
      (t.kind === 'strip' ? (t.hp === 0 ? 8 : 6) : 0) +
      (t.id === s.priority ? 3 : 0) +
      (t.base != null ? 1 + (100 - t.hp) / 100 : 0) +
      (t.hp === 0 ? 1 : 0)
    const tasks = [...sections.filter((r) => s.health[r.i] < 2), ...s.sites.filter((b) => b.hp < 100)]
      .filter((t) => !s.jobs[t.id])
      .sort((a, b) => priority(b) - priority(a))
    for (const t of tasks) {
      const road = t.i !== undefined
      const possible = road ? [t.a, t.b].filter((i) => i < fields.length) : [t.base]
      // Busy crews keep their reservation until the entire job is finished.
      const free = s.units
        .filter(
          (u) =>
            !u.dead &&
            !u.enemy &&
            !u.order &&
            !u.job &&
            !u.manual &&
            !u.service &&
            !u.waitFor &&
            !u.escort &&
            !u.external &&
            u.fuel > (road ? u.tank * 0.35 : 1) &&
            u.role === 'engineer' &&
            (u.mode === 'idle' || u.mode === 'return' || u.mode === 'parking'),
        )
        .sort((a, b) => dist(a, t.center || t) - dist(b, t.center || t))
      let crew = free.find((u) => possible.includes(u.base))
      const local = s.units.some(
        (u) =>
          !u.dead &&
          !u.enemy &&
          !u.escort &&
          u.role === 'engineer' &&
          possible.includes(u.dest ?? u.base) &&
          (!u.carrier || road || this.canReceive(t.base, carrierType(this.byId.get(u.carrier) || {}))),
      )
      // A neighbouring crew can lend a hand even if there is no vacant slot.
      // Keep its original home, including throughout its return journey.
      if (!crew && !local && s.settings.autoSupply && (road || !this.room(t.base, 'ground'))) {
        crew = free
          .sort((a, b) => Number(!!a.base) - Number(!!b.base))
          .find(
            (u) =>
              !s.sites.some((p) => p.base === u.base && p.kind === 'strip' && p.hp < 100) &&
              free.some((v) => v !== u && v.base === u.base),
          )
      }
      if (!crew) continue
      const path = []
      if (dist(crew, t.center || t) < 220 && (road || crew.mode === 'return')) {
        const end = t.center || t
        path.push([
          end.x,
          end.z + (road ? 1.6 : t.kind === 'strip' ? 4.6 : t.base && end.z < fields[t.base].z - 8 ? -7 : 7),
          0,
          6,
        ])
      } else if (road || !possible.includes(crew.base)) {
        path.push(...workRoute(crew.base, t, possible, s.health))
      } else {
        const field = fields[t.base]
        // Service northern buildings from behind the hangars. The old
        // approach cut between a parked aircraft and the western guard post.
        const x = field.x + layout[t.base].repairX
        const north = t.base && t.z < field.z - 8
        const z = t.z + (t.kind === 'strip' ? 4.6 : north ? -7 : 7)
        if (t.z < field.z + 7) path.push([x, crew.z, 0, 6], [x, z, 0, 6])
        path.push([t.x, z, 0, 5])
      }
      s.jobs[t.id] = crew.id
      const homePath = path
        .slice(0, -1)
        .reverse()
        .map((p) => (road ? [p[0], p[1], 0, groundPace.road] : p))
        .concat([roadPoint(slotPos(crew))])
      Object.assign(crew, { mode: 'job', path, homePath, job: t.id, work: 0 })
      if (s.priority === t.id) s.priority = null
      this.log(fields[crew.base].name + ' 工程队前往 ' + t.name, 'repair')
    }
  }
  supply(i, b) {
    const { s } = this
    const ground = this.assigned(i, 'ground'),
      posts = layout[i].posts
    const gaps = () =>
      Array.from({ length: posts }, (_, j) => j).filter(
        (j) => !ground.some((g) => defenseVehicle(g) && g.slot === j),
      )
    // Move a real reserve, leaving its previous position empty.
    for (const slot of gaps()) {
      const reserves = ground.filter(
        (g) => !g.manual && !outOfService(g) && g.mode === 'idle' && defenseVehicle(g) && g.slot >= posts,
      )
      const g = reserves.find((v) => v.role === defensePostRole(i, slot)) || reserves[0]
      if (!g) break
      const occupied = ground.find((other) => other.slot === slot)
      if (occupied) {
        if (occupied.manual || outOfService(occupied) || occupied.mode !== 'idle' || occupied.order) continue
        occupied.slot = g.slot
        occupied.mode = 'parking'
      } else if (!this.vacant(i, 'ground').includes(slot)) continue
      g.slot = slot
      g.reserve = false
      g.mode = 'parking'
      this.log(fields[i].name + ' · ' + g.name + ' 前往补位', 'ok')
    }
    if (
      s.settings.autoSupply &&
      !ground.some((g) => g.role === 'engineer') &&
      s.sites.some((p) => p.base === i && p.hp < 100)
    )
      this.requestEngineers(i)
    // Reinforcement decisions wait for all bases to report.
  }
}
