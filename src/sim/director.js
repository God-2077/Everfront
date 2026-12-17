import {
  groundPace,
  fields,
  layout,
  itineraries,
  levels,
  zones,
  dist,
  point,
  nodes,
  sections,
  clamp,
  X,
  Z,
} from './map.js'
import {
  airborne,
  airPace,
  canLaunch,
  circle,
  fly,
  move,
  moveRoad,
  reverseRoad,
  setRoad,
  height,
  heading,
} from './motion.js'
import {
  engage,
  assignWings,
  rendezvous,
  together,
  releaseMember,
  followWing,
  sceneMarker,
  responseName,
} from './formations.js'
import { animatePass, beginBurst } from './pulses.js'
import { castArc, castBomb, cueMount, passTraffic, beginActions, availableAction, bookAction } from './beats.js'
import { carrierType } from './airlift.js'
import { border, castRole, choreograph, reportSource, profile, sides } from './theater.js'
import { waves, updateControl, highPatrol, levelsOfPressure, composition, space } from './campaign.js'
import { planServices, emergencyRelease } from './support.js'
import { Logistics } from './logistics.js'

export const raidNames = { air: '空中袭扰', ground: '地面来袭', mixed: '联合来袭' }
export const objectives = {
  auto: '自主行动',
  base: '袭击基地',
  patrol: '干扰巡逻',
  road: '破坏道路',
  column: '袭击地面部队',
}
function next(items, ref) {
  let found = null,
    d = Infinity
  for (const u of items) {
    const dx = u.x - ref.x,
      dz = u.z - ref.z
    const gap = dx * dx + dz * dz
    if (gap < d) {
      found = u
      d = gap
    }
  }
  return found
}
// Distant groups should cost one lookup per member rather than a search
// through every actor in every other group.
function neighborhoods(units) {
  const cells = new Map(),
    cache = new Map()
  const key = (u) => Math.floor(u.x / 512) * 128 + Math.floor(u.z / 512)
  for (const u of units) {
    const k = key(u)
    if (!cells.has(k)) cells.set(k, [])
    cells.get(k).push(u)
  }
  return (u) => {
    const k = key(u)
    let nearby = cache.get(k)
    if (nearby) return nearby
    nearby = []
    for (let a = -128; a <= 128; a += 128)
      for (let b = -1; b <= 1; b++) {
        const list = cells.get(k + a + b)
        if (list) nearby.push(...list)
      }
    cache.set(k, nearby)
    return nearby
  }
}
const groundedAir = (u) =>
  !!u &&
  u.kind === 'air' &&
  !u.dead &&
  !u.gone &&
  u.mode !== 'waiting' &&
  u.mode !== 'cargo' &&
  !airborne(u)
const surface = (u) => !!u && (u.kind === 'ground' || groundedAir(u))
const flakFlight = (u) => !!u && u.kind === 'air' && u.mode === 'flight' && !u.dead && !u.gone
const salvoTarget = (world, id) => {
  if (typeof id === 'number') return world.byId.get(id) || world.s.units.find((u) => u.id === id)
  if (typeof id !== 'string') return null
  return id.startsWith('r')
    ? sections[Number(id.slice(1))]
    : world.s.sites.find((p) => p.id === id)
}
const fighters = ['f16', 'f15', 'f22', 'f35']
const duties = ['追击', '缠斗', '规避', '脱离', '僚机掩护']
export class Director extends Logistics {
  interval() {
    const k = this.s.settings.pressure
    const [, gap, range] = levelsOfPressure[k] || levelsOfPressure[1]
    return gap + range * this.rand()
  }
  launch(team, tour, contact = 0, delay = 0) {
    if (!team.length) return
    const { s } = this,
      wing = ++s.seq,
      b = s.bases[team[0].base]
    const zone = tour[0],
      duration = levels[b.level].rotation + this.rand() * 20
    team.forEach((u, rank) => {
      Object.assign(u, {
        rank,
        cover: null,
        rival: 0,
        manualReturn: false,
        zone,
        wing,
        tour,
        leg: 0,
        mode: 'queued',
        at: s.t + delay + rank * 1.2,
        back: false,
        contact: 0,
        assignment: 0,
        duration,
        task: '前往 ' + zones[zone].name,
      })
    })
    b.next = s.t + levels[b.level].interval
    this.log(
      fields[team[0].base].name +
        ' · ' +
        team.length +
        ' 架编队' +
        (contact ? ' 出动支援' : ' 巡逻 ' + zones[zone].name),
      'air',
    )
  }
  recall(u) {
    delete u.manual
    if (u.assignment) releaseMember(this, u)
    if (u.mode === 'queued') {
      u.mode = 'parked'
      u.wing = 0
    } else u.back = true
    u.contact = 0
    u.manualReturn = true
  }
  mass(up) {
    const { s } = this
    s.recall = !up
    s.recallComplete = false
    if (!up) {
      for (const u of s.units)
        if (
          !u.enemy &&
          u.kind === 'air' &&
          !u.dead &&
          !u.order &&
          !u.lift &&
          !u.escort &&
          u.mode !== 'parked'
        )
          this.recall(u)
      this.log('全体返航 · 暂停自动出动', 'air', true)
      return
    }
    for (let i = 0; i < fields.length; i++) {
      if (s.bases[i].occupied) continue
      const stock = this.available(i, 'air').concat(
        this.assigned(i, 'air').filter((u) => u.heli && canLaunch(u)),
      )
      for (let j = 0; j < stock.length; j += 3) this.launch(stock.slice(j, j + 3), this.zone(i), 0, j)
    }
    this.log('全部可用飞机加入出动队列', 'air', true)
  }
  zone(i) {
    const choices = itineraries[i]
    const active = new Set(
      this.s.units
        .filter((u) => !u.dead && !u.enemy && !u.back && u.wing && u.tour)
        .map((u) => u.tour.join('/')),
    )
    const unused = choices.filter(
      (path) => !active.has(path.join('/')) && !active.has([...path].reverse().join('/')),
    )
    const paths = unused.length ? unused : choices
    const tour = paths[Math.floor(this.rand() * paths.length)]
    return this.rand() < 0.5 ? [...tour].reverse() : tour
  }
  schedule(i, b) {
    const { s } = this
    const contacts = s.raids.filter((r) => r.report && r.target === i)
    const inbound = contacts.filter((r) => !r.leave)
    b.threat = inbound.reduce((n, r) => n + r.strength, 0)
    const air = this.assigned(i, 'air').filter((u) => !u.order && !u.lift)
    const damaged = s.sites.some((p) => p.base === i && p.hp < 100)
    const closed = s.sites.filter((p) => p.base === i && p.kind === 'strip' && !p.hp)
    b.trapped = air.filter(
      (u) =>
        !u.heli &&
        ['parked', 'queued', 'taxi', 'roll'].includes(u.mode) &&
        closed.some((p) => p.strip === layout[i].stands[u.slot].s),
    ).length
    b.grounded = !this.operable(i)
    const danger = inbound.some((r) => r.close)
    const ready = air.filter(
      (u) => !u.back && (u.mode === 'flight' || ((!b.grounded || u.heli) && u.mode !== 'home')),
    )
    b.shortfall = inbound.some((r) => !ready.some((u) => this.capable(u, r)))
    const level =
      b.trapped || (b.threat && (b.grounded || b.shortfall || (danger && b.threat >= 7) || b.threat >= 12))
        ? 5
        : b.threat && (b.threat >= 7 || air.length < b.goal.air * 0.65 || inbound.some((r) => r.approaching))
          ? 4
          : b.threat >= 4
            ? 3
            : contacts.length
              ? 2
              : damaged || s.raids.some((r) => r.report && !r.leave)
                ? 1
                : 0
    const desired = b.occupied ? 5 : Math.max(b.floor, level)
    if (desired > b.level || (desired < b.level && s.t > b.hold)) {
      b.level = desired > b.level ? desired : b.level - 1
      b.hold = s.t + 17
      b.next = Math.min(b.next, s.t + 1)
      this.log(fields[i].name + ' · 战备转入' + levels[b.level].name, b.level >= 2 ? 'warn' : 'ok')
    }
    if (!b.threat) b.rebalanced = false
    const rule = levels[b.level]
    const aircraft = air
    const stock = aircraft.filter((u) => canLaunch(u) && (u.readyAt <= s.t || b.level === 5))
    for (const u of aircraft) u.standby = false
    for (const [n, u] of stock.entries()) u.standby = n < rule.ready
    const posts = this.assigned(i, 'ground')
    for (const u of posts) if (u.mode === 'idle') u.task = u.reserve ? '预备值勤' : rule.ground
    if (b.occupied) return
    this.supply(i, b)
    if (!s.settings.autoFlight || s.recall) return
    const urgent = inbound
      .filter((r) => r.close || (r.approaching && r.strength >= 8))
      .sort((a, c) => Number(c.close) - Number(a.close) || c.strength - a.strength)
    if (urgent.length && this.operable(i)) {
      const pool = air.filter(
        (u) =>
          !u.dead &&
          !u.enemy &&
          !u.manual &&
          !u.order &&
          !u.lift &&
          !u.assignment &&
          !u.receiver &&
          !u.refuel &&
          !u.heli &&
          !u.back &&
          u.mode === 'parked' &&
          (u.y ?? 0) <= 0.01 &&
          (u.waitFor === 'fueler' ||
            u.waitFor === 'ammo' ||
            u.service?.type === 'fueler' ||
            u.service?.type === 'ammo'),
      )
      const used = new Set()
      const ready = []
      for (const r of urgent) {
        const want = clamp(Math.ceil(r.strength / 2), 2, 6)
        const pts = pool
          .filter(
            (u) =>
              !used.has(u.id) &&
              this.capable(u, r) &&
              (u.fuel ?? 0) >= (u.tank ?? 0) * 0.3 &&
              (u.hp ?? 0) >= (u.maxHp ?? 100) * 0.32 &&
              (u.arcs || 0) + (u.rounds || 0) + (u.bombs || 0) >= 1 &&
              (u.waitFor === 'fueler' || u.service?.type === 'fueler'
                ? (b.fuel ?? 0) >= 100
                : (b.ammo ?? 0) >= 60),
          )
          .sort((a, c) => {
            const sa = (a.fuel ?? 0) / (a.tank || 1) + (a.hp ?? 0) / (a.maxHp ?? 100)
            const sc = (c.fuel ?? 0) / (c.tank || 1) + (c.hp ?? 0) / (c.maxHp ?? 100)
            return sc - sa || a.id - c.id
          })
        let chosen = 0
        for (const u of pts) {
          if (chosen >= want) break
          if (!emergencyRelease(this, u) || !canLaunch(u)) continue
          used.add(u.id)
          ready.push(u)
          chosen++
        }
      }
      for (let j = 0; j < ready.length; j += 4) {
        const team = ready.slice(j, j + 4)
        this.launch(team, this.zone(i))
        for (const u of team) u.cover = i
      }
    }
    for (const u of air) {
      if (u.mode !== 'home' || u.needHome || u.manual || !(b.grounded || danger) || u.manualReturn) continue
      const raid = inbound.find((r) => this.capable(u, r))
      if (!raid) continue
      const tour = this.zone(i)
      Object.assign(u, {
        mode: 'flight',
        wing: ++s.seq,
        back: false,
        contact: 0,
        cover: i,
        rival: 0,
        tour,
        leg: 0,
        zone: tour[0],
        duration: rule.rotation,
        since: s.t,
      })
    }
    highPatrol(this, i, b, air, danger)
    if (b.level === 5) {
      // Mobilisation also launches a local guard. Only the shared board
      // can assign aircraft to an incident or send them away in pursuit.
      for (let j = 0; j < stock.length; j += 4) {
        const team = stock.slice(j, j + 4)
        this.launch(team, this.zone(i))
        for (const u of team) u.cover = i
      }
      return
    }
    if (s.t < b.next || (contacts.length && (b.level < 3 || danger))) return
    const active = aircraft.filter(
      (u) => u.wing && !u.back && !(u.mode === 'flight' && s.t - u.since > u.duration - 20),
    )
    const wings = new Set(active.map((u) => u.wing))
    const target = rule.groups + (i === 0 ? 1 : 0)
    if (wings.size >= target || !stock.length) return
    const allowed = stock.length - (b.threat ? 0 : rule.ready)
    const n = Math.min(allowed, rule.size)
    if (n <= 0) return
    const score = (u) => (fighters.includes(u.role) ? 3 : 0) + Number(!!u.standby) - u.flown * 2
    stock.sort((a, b) => score(b) - score(a))
    const watch = stock.find((u) => u.role === 'e3')
    const team = stock.filter((u) => !carrierType(u) && u !== watch).slice(0, n)
    if (watch && !aircraft.some((u) => u.role === 'e3' && u.mode !== 'parked') && team.length >= 2)
      team.push(watch)
    if (team.length < 2) return
    this.launch(team, this.zone(i))
    if (damaged) b.next += 6
  }
  raid(kind, size, target) {
    const { s } = this
    if (!raidNames[kind]) return false
    const config = typeof size === 'object' ? size : null
    size = clamp(Math.round(config?.size ?? size) || 1, 1, 3)
    const mission = Object.hasOwn(objectives, config?.objective) ? config.objective : 'auto'
    target = fields[target] ? target : Math.floor(this.rand() * fields.length)
    const { entry, origin, side, offroad } = border(this, kind, target, config?.side)
    const air = kind === 'ground' ? 0 : Number(config?.air ?? size * 2)
    const ground = kind === 'air' ? 0 : Number(config?.ground ?? size + 1)
    const room = space(s)
    if (
      !Number.isInteger(air) ||
      !Number.isInteger(ground) ||
      air > Math.min(120, room.air) ||
      ground > Math.min(120, room.ground) ||
      air < (kind === 'ground' ? 0 : 1) ||
      ground < (kind === 'air' ? 0 : 1)
    )
      return false
    const airplanes = composition('air', air, config),
      cars = composition('ground', ground, config)
    if (!airplanes || !cars) return false
    const id = ++s.seq
    const split = config?.formation === 'split' || (config?.formation !== 'one' && air >= 12)
    const groups =
      config?.formation === 'one' ? 1 : Math.max(config?.formation === 'split' ? 2 : 1, Math.ceil(air / 24))
    const escorts = new Set()
    const bomberRanks = airplanes.flatMap((role, i) => (role === 'bomber' ? [i] : []))
    if (bomberRanks.length) {
      const need = Math.min(4, Math.max(2, Math.ceil(bomberRanks.length / 2)))
      const escortPool = ['f16', 'f15', 'f22', 'f35', 'a10']
      for (let i = 0; i < air && escorts.size < need; i++) {
        if (!escortPool.includes(airplanes[i]) || (split && i % 2 === 0)) continue
        escorts.add(i)
      }
      for (let i = 0; i < air && escorts.size < need; i++)
        if (escortPool.includes(airplanes[i]) && (!split || i % 2 === 1)) escorts.add(i)
    }
    const r = {
      id,
      kind,
      size,
      target,
      entry,
      origin,
      side,
      offroad,
      formation: config?.formation || 'auto',
      escort: kind === 'mixed' && !!config?.escort,
      intensity: config?.intensity || 0,
      groups,
      split,
      start: s.t,
      until:
        s.t +
        70 +
        size * 12 +
        Math.max(0, (config?.intensity || 0) - 3) * 95 +
        (ground && !offroad
          ? (this.travel(entry, target) * groundPace.road) / groundPace.visitor
          : dist(fields[target], origin) / (ground ? groundPace.cross : airPace.visitor)),
      report: false,
      phase: '入境',
      initial: air + ground,
      strength: air + ground,
      leave: false,
      turn: 0,
      review: s.t + 8,
      wait: kind === 'mixed' ? 7 : size * 2,
      mission,
      air,
      ground,
      objective: mission === 'auto' ? ['road', 'base', 'column'][Math.floor(this.rand() * 3)] : mission,
    }
    s.raids.push(r)
    this.raidIndex.set(id, r)
    const gateBusy = s.units.filter(
      (u) => u.kind === 'air' && !u.dead && u.entry === entry && u.mode === 'waiting',
    )
    const releaseAt = Math.max(s.t, ...gateBusy.map((u) => u.at + 1.25))
    for (let j = 0; j < air + ground; j++) {
      const isAir = j < air
      const u = this.make(target, isAir ? 'air' : 'ground', 0, isAir ? airplanes[j] : cars[j - air], true)
      const rank = isAir ? j : j - air
      Object.assign(u, {
        ...origin,
        wing: id,
        rank,
        entry,
        at: (isAir ? releaseAt : s.t) + rank * (isAir ? 0.32 : 0.2),
        mode: 'waiting',
        y: isAir ? 13 + (rank % 24) : 0,
        h: heading(origin, fields[target]),
        v: isAir ? 16 : 7,
        task: '入境',
        group: rank % 2 === 1 ? '协同' : '领队',
        crossCountry: !isAir && !!offroad,
        bomberEscort: isAir && escorts.has(rank),
      })
      if (isAir || offroad) {
        const spread = (rank - ((isAir ? air : ground) - 1) * 0.5) * (isAir ? 6 : 5)
        if (Math.abs(origin.z) === Z) u.x += spread
        else u.z += spread
        u.gate = point(u.x, u.z)
      }
    }
    this.log(raidNames[kind] + ' · ' + r.initial + ' 个单位从' + sides[side] + '侧进入', 'warn', true)
    s.next = s.t + this.interval()
    return true
  }
  capable(u, r) {
    if (r.air === 0) return u.strike
    if (r.ground === 0) return u.fast
    return r.kind === 'ground' ? u.strike : r.kind === 'air' ? u.fast : u.fast || u.strike
  }
  missionGoal(r, lead, allies) {
    const { s } = this
    const center = fields[r.target]
    // Never choose the access road assigned to a friendly ground column.
    const used = new Set(s.raids.filter((v) => v.kind !== 'air').map((v) => v.entry - fields.length + 8))
    for (const u of s.units) if (u.enemy && !u.dead && u.mode === 'road' && u.road >= 0) used.add(u.road)
    if (r.objective === 'road') {
      const available = sections.filter(
        (seg) => (seg.a === r.target || seg.b === r.target) && s.health[seg.i] && !used.has(seg.road),
      )
      const seg =
        available.find((v) => v.i === r.section) ||
        available.sort((a, b) => dist(a.center, lead) - dist(b.center, lead))[0]
      r.section = seg?.i
      if (seg) return seg.center
    }
    if (r.objective === 'column' || (r.objective === 'patrol' && r.kind === 'ground')) {
      const mobile = s.units.filter(
        (g) => g.kind === 'ground' && !g.dead && !g.enemy && !['waiting', 'cargo'].includes(g.mode),
      )
      const eligible = mobile.filter((g) => g.order || g.escort || g.job)
      const victim = next(eligible.length ? eligible : mobile.filter((g) => g.base === r.target), lead)
      if (victim) {
        r.victim = victim.id
        return victim
      }
    }
    if (r.objective === 'patrol') {
      const patrols = allies.filter(
        (u) =>
          (u.contact === r.id || !u.contact) && dist(lead, u) < Math.max(12000, dist(lead, center) + 500),
      )
      let victim = patrols.find((u) => u.id === r.victim)
      if (!victim && patrols.length) victim = patrols[Math.floor(this.rand() * patrols.length)]
      if (victim) {
        r.victim = victim.id
        return victim
      }
      return zones[itineraries[r.target][0][0]]
    }
    return center
  }
  evaluate(r, allies) {
    const { s } = this,
      squad = s.units.filter((u) => u.enemy && !u.dead && u.wing === r.id)
    r.strength = squad.length
    const lead = squad.find((u) => u.mode !== 'waiting')
    if (!lead) return
    r.air = squad.filter((u) => u.kind === 'air').length
    r.ground = r.strength - r.air
    if (r.escort) r.column = squad.find((v) => v.kind === 'ground' && v.mode !== 'waiting')?.id
    if (r.leave) {
      if (!r.report) {
        const source = reportSource(this, squad)
        if (source) {
          r.report = true
          r.source = source
        }
      }
      return
    }
    choreograph(this, r, squad, allies)
    const b = fields[r.target],
      d = dist(lead, b)
    const nearest = Math.min(...squad.map((u) => dist(u, b)))
    r.close = nearest < 820
    r.approaching = nearest < 3200
    if (!r.report) {
      const source = reportSource(this, squad)
      if (source) {
        r.report = true
        r.source = source
        this.log(source + ' 通报来袭 · 五站共享', 'warn', true)
      }
    }
    if (s.t >= r.until || r.strength <= r.initial * 0.3) {
      r.leave = true
      r.phase = '撤退'
      this.log('来袭编队脱离，向边界撤离', 'ok')
      for (const u of squad) {
        if (u.kind === 'ground') {
          if (u.mode === 'waiting') {
            u.gone = true
          } else if (u.mode === 'road' && u.end !== r.entry) reverseRoad(u, r.entry)
          else if (u.mode === 'road') continue
          else if (u.mode !== 'waiting') u.mode = u.crossCountry ? 'exitCross' : 'exitGate'
        }
        u.task = '撤离'
      }
      return
    }
    if (d < 128 && !r.arrived) r.arrived = s.t
    r.phase = !r.arrived ? '接近' : s.t < r.arrived + r.wait ? '外围盘旋' : '协同袭扰'
    if (s.t >= r.review && (!r.mission || r.mission === 'auto')) {
      r.review = s.t + 13
      r.turn++
      const transit = s.units.some((u) => u.order && u.mode === 'road' && dist(u, lead) < 180)
      r.objective = transit
        ? 'column'
        : s.health[r.target + 8] === 0
          ? 'base'
          : ['base', 'road', 'patrol'][r.turn % 3]
      if (
        r.kind === 'air' &&
        !r.changed &&
        r.strength >= 4 &&
        r.arrived &&
        s.bases[r.target].level >= 3 &&
        s.t < r.until - 40
      ) {
        const alt = fields.findIndex((v, i) => i !== r.target && s.bases[i].level < 2 && dist(v, b) < 16500)
        if (alt >= 0) {
          r.changed = true
          r.target = alt
          r.until += dist(fields[alt], b) / 47
          r.arrived = 0
          this.log('来袭编队转向 ' + fields[alt].name, 'warn')
        }
      }
    }
    if (r.objective !== 'road') delete r.section
    const goal = this.missionGoal(r, lead, allies)
    r.goal = point(goal.x, goal.z)
    if (!r.planned && r.mission && r.mission !== 'auto' && r.mission !== 'base') {
      r.until = Math.max(
        r.until,
        s.t + 95 + dist(lead, goal) / (r.kind === 'ground' ? groundPace.cross : airPace.visitor),
      )
      r.planned = true
    }
    if (r.mission && r.mission !== 'auto' && r.mission !== 'base') r.phase = objectives[r.mission]
  }
  // Arcs use abstract score rolls. Short bursts use animated sprite contact.
  encounter(r, board) {
    const { s } = this
    const foe = s.units.filter((u) => u.enemy && !u.dead && u.wing === r.id && u.mode !== 'waiting')
    const allies =
      board?.allies ||
      s.units.filter((u) => !u.enemy && !u.dead && u.mode !== 'waiting' && u.mode !== 'cargo')
    const nearFoes = board ? neighborhoods(foe) : () => foe
    const stations = s.sites.filter((v) => v.hp && v.base === r.target)
    const squadBombers = foe.filter((v) => v.role === 'bomber')
    passTraffic(this, r, foe)
    const wing = allies.filter((u) => u.contact === r.id || (u.manual && u.mode === 'flight' && !u.back))
    const crew = allies.filter((u) => u.kind === 'ground')
    const surfaceTargets = crew.concat(allies.filter(groundedAir))
    const nearBase = fields[r.target]
    const clash = (u, t, power) => {
      if (!t || u.service || u.waitFor || u.dead || t.dead || s.t < u.cool || u.burst || !profile(u).reach)
        return false
      const gap = dist(u, t.center || t)
      if (gap > profile(u).reach || !availableAction(this, u, t)) return false
      if (u.salvo) return false
      if (u.role === 'bomber') {
        if (!u.bombs) return false
        if (!castBomb(this, u, t, power)) return false
        u.cool = s.t + 5 + this.rand() * 3
        return true
      }
      if (
        gap <= 57 &&
        u.rounds > 0 &&
        !['bomber', 'mq9'].includes(u.role) &&
        (t.kind === 'air' || t.kind === 'ground')
      ) {
        bookAction(this, u, t)
        beginBurst(this, u, t)
        u.cool = s.t + 2.35 + this.rand()
      } else {
        if (!u.arcs) return false
        if (!castArc(this, u, t, power)) return false
        u.cool = s.t + 4 + this.rand() * 5
      }
      return true
    }
    for (const u of wing) {
      if ((!u.manual && !together(this, u)) || (u.manual?.action === 'intercept' && !u.manual.joined))
        continue
      const target =
        foe.find((v) => v.id === u.manual?.target) ||
        next(
          foe.filter(
            (t) => !t.dead && availableAction(this, u, t) && (t.kind === 'ground' ? u.strike : u.fast),
          ),
          u,
        )
      u.rival = target?.id
      if (!u.manual && target && dist(u, target) <= profile(u).reach) engage(this, u)
      if (target && u.strike && target.kind === 'ground') u.task = '协同对地'
      if (
        clash(u, target, 0.61) &&
        !r.leave &&
        target.kind === 'air' &&
        !target.dead &&
        !target.skirmished &&
        target.role !== 'e3'
      ) {
        // Give the encounter its own animation beat before the next travel leg.
        target.skirmished = true
        target.breakUntil = s.t + 12 + this.rand() * 6
        target.breakAt = point(target.x, target.z)
      }
    }
    for (const u of crew) {
      if (!['flak', 'shield', 'guard'].includes(u.role) || u.cool > s.t) continue
      const target = next(
        nearFoes(u).filter(
          (t) =>
            !t.dead &&
            availableAction(this, u, t) &&
            (u.role === 'guard' ? surface(t) : u.role === 'flak' ? flakFlight(t) : t.kind === 'air'),
        ),
        u,
      )
      const manual = u.manual?.target && this.byId.get(u.manual.target)
      cueMount(
        this,
        u,
        manual && (u.role !== 'flak' || flakFlight(manual)) ? manual : target,
      )
    }
    for (const b of s.sites)
      if (b.kind === 'battery' && b.hp) {
        b.role = 'battery'
        cueMount(
          this,
          b,
          next(
            nearFoes(b).filter((t) => !t.dead && t.kind === 'air' && availableAction(this, b, t)),
            b,
          ),
        )
      }
    for (const u of foe) {
      if (u.dead || u.role === 'e3' || ((r.leave || u.leaving) && u.kind === 'air')) continue
      const nearby = board ? board.near(u) : allies
      if (board && u.kind === 'ground' && ((!nearby.length && dist(nearBase, u) > 500) || u.role === 'truck'))
        continue
      const victim =
        u.kind === 'ground'
          ? null
          : next(
              nearby.filter((g) => !g.dead && (g.order || g.escort || g.lift || g.id === r.victim)),
              u,
            )
      const guardPlane = u.bomberEscort ? next(squadBombers, u) : null
      const flightOnly = u.role === 'flak'
      const flyer = next(
        nearby.filter(
          (a) =>
            !a.dead &&
            (flightOnly
              ? a.kind === 'air' && a.mode === 'flight' && !a.gone
              : a.mode === 'flight' || groundedAir(a)) &&
            availableAction(this, u, a) &&
            (!u.bomberEscort || (guardPlane && dist(a, guardPlane) < 700)) &&
            (a.manual ||
              u.manual ||
              a.contact === r.id ||
              a.id === r.victim ||
              u.kind === 'ground' ||
              groundedAir(a)),
        ),
        u,
      )
      const road = sections[r.section]
      const goal = next(
        (board ? nearby : surfaceTargets).filter((v) => surface(v) && !v.dead && availableAction(this, u, v)),
        u,
      )
      const site =
        !board || dist(nearBase, u) < 500
          ? next(
              stations.filter((t) => availableAction(this, u, t)),
              u,
            )
          : null
      if (u.kind === 'ground') {
        if (u.manual?.target && this.byId.has(u.manual.target))
          cueMount(this, u, this.byId.get(u.manual.target))
        else if (u.role === 'guard' && !r.leave && !u.leaving) {
          const prop = r.objective === 'road' && road && s.health[road.i] ? road : null
          const nearSite = site && (!goal || dist(site, u) < dist(goal, u))
          cueMount(this, u, prop || (nearSite ? site : goal))
        } else if (u.role === 'flak') {
          const manual = u.manual?.target && this.byId.get(u.manual.target)
          cueMount(this, u, manual && flakFlight(manual) ? manual : flyer)
        } else if (u.role === 'shield') cueMount(this, u, flyer)
        continue
      }
      const choose =
        flyer &&
        (u.bomberEscort
          ? dist(flyer, u) < profile(u).reach
          : u.role !== 'bomber' &&
            dist(flyer, u) < profile(u).reach &&
            (u.rank % 2 || r.objective === 'patrol'))
      const focus = r.mission && r.mission !== 'auto'
      const ordered = u.manual?.target && this.byId.get(u.manual.target)
      const bomberTarget =
        u.role === 'bomber'
          ? (ordered && ordered.kind !== 'air' ? ordered : null) ||
            (r.objective === 'road' && road && s.health[road.i] && dist(u, road.center) < profile(u).reach
              ? road
              : null) ||
            (site &&
            dist(u, site) < profile(u).reach &&
            (!goal || dist(u, goal) >= profile(u).reach || this.rand() < 0.5)
              ? site
              : goal && goal.kind !== 'air' && dist(u, goal) < profile(u).reach
                ? goal
                : null)
          : null
      const target =
        u.role === 'bomber'
          ? bomberTarget
          : ordered ||
        (choose
          ? flyer
          : r.objective === 'road' && road && s.health[road.i] && dist(u, road.center) < profile(u).reach
            ? road
            : r.objective === 'patrol' && focus
              ? u.kind === 'air'
                ? flyer
                : goal
              : r.objective === 'column' && focus
                ? victim && dist(u, victim) < profile(u).reach
                  ? victim
                  : goal
                : r.objective === 'road' && focus
                  ? null
                  : victim && dist(u, victim) < 54
                    ? victim
                    : goal && dist(u, goal) < 45 && this.rand() < 0.55
                      ? goal
                      : site)
      if (u.kind === 'air' && r.phase === '协同袭扰') {
        const objective =
          u.role === 'bomber'
            ? r.objective === 'column' && victim && victim.kind !== 'air' && dist(victim, u) < 850
              ? victim
              : r.objective === 'road' && road && s.health[road.i] && dist(u, road.center) < 2200
                ? road.center
                : target && target.kind !== 'air' && dist(target.center || target, u) < 400
                  ? target.center || target
                  : nearBase
            : r.objective === 'column' && victim && dist(victim, u) < 850
              ? victim
              : r.objective === 'road' && road && s.health[road.i] && dist(u, road.center) < 2200
                ? road.center
                : target && dist(target.center || target, u) < 400
                  ? target.center || target
                  : nearBase
        u.goal = point(objective.x, objective.z)
      }
      if (clash(u, target, 0.57) && target === road) u.task = '道路袭扰'
    }
  }

  sortie(u, dt) {
    const { s } = this
    if (u.assignment && rendezvous(this, u, dt)) return
    const raid = u.contact && s.raids.find((r) => r.id === u.contact)
    const anchor = zones[u.zone]
    let goal,
      alt = height(u),
      vel = u.heli ? 10 : 16
    const lead = this.leaders.get(u.wing)
    if (raid) {
      if (u.dodgeUntil > s.t) {
        fly(u, circle(u, u.h + (u.id % 2 ? 1 : -1), 25), height(u) + 4, 22, dt)
        return
      }
      if (animatePass(this, u, dt)) return
      if (u.role === 'bomber' && u.salvo) {
        const target = salvoTarget(this, u.salvo.target),
          dest = target && (target.center || target)
        if (target && !target.dead && !target.gone && target.hp !== 0 && target.kind !== 'air' && dest) {
          u.task = '俯冲轰炸'
          fly(u, dest, height(u), 16, dt, false, true)
          return
        }
      }
      const team = this.responses.get(u.wing)
      const guide = team?.lead
      const prev = this.byId.get(u.rival)
      const rival =
        prev && !prev.dead && prev.wing === raid.id
          ? prev
          : this.leaders.get(raid.id) ||
            s.units.find((v) => v.enemy && !v.dead && v.wing === raid.id && v.mode !== 'waiting')
      goal = raid.goal || fields[raid.target]
      u.task = responseName(u.responseRole)
      if (!u.engaged && guide && guide !== u && !guide.dead && (!rival || dist(u, rival) > 62)) {
        if (dist(guide, u) < 160) {
          followWing(u, guide, dt)
          return
        }
        // A separated cluster still travels together while catching the lead.
        const local = team.find((v) => v.contact && dist(u, v) < 145)
        if (local && local !== u) {
          followWing(u, local, dt)
          return
        }
      }
      if (rival && !rival.dead) {
        const d = dist(u, rival)
        const phase = (Math.floor(s.t / 4) + u.rank) % 5
        if (d > 62) {
          goal = sceneMarker(raid, rival, u, s.t, u.responseRole)
          // Keep the moving animation in reach even as the transit easing ends.
          vel = Math.min(airPace.group, Math.max(26, (rival.v || 0) + 17))
        } else {
          engage(this, u)
          if (!raid.leave) u.task = rival.kind === 'ground' ? '协同对地' : duties[phase]
          goal = circle(rival, (phase === 3 ? u.h : s.t * 0.45) + u.rank, [6, 18, 24, 39, 15][phase])
          alt += Math.sin(s.t * 0.78 + u.rank) * 4
          if (rival.kind === 'air' && rival.v > 27 && d > 22) {
            goal = rival
            vel = Math.min(airPace.group, rival.v + 16)
          } else vel = Math.max(phase === 3 ? 20 : 16, rival.kind === 'air' ? rival.v : 0)
        }
      }
    } else if (u.contact) {
      u.contact = 0
      u.rival = 0
    }
    if (!goal && u.cover != null) {
      if (s.bases[u.cover].level >= 3 || (u.cover === u.base && s.bases[u.cover].threat)) {
        u.task = (u.cover === u.base ? '基地留守 ' : '增援 ') + fields[u.cover].name
        // Distinct, stable holding positions for the mobilised home roster.
        const ring = u.slot % 5
        const radius = 230 + ring * 48 + (u.cover === u.base ? 0 : 290)
        const phase = u.slot * 2.4 + u.base * 1.71
        goal = circle(fields[u.cover], s.t * 0.045 + phase, radius)
        alt = height(u) + ring * 2
      } else {
        delete u.cover
        u.back = true
        return
      }
    }
    if (!goal) {
      // Each tour visits four separate regions and returns to base. There is no
      // stationary patrol orbit. Wingmen inherit progress after forming up.
      const following =
        lead &&
        lead !== u &&
        lead.mode === 'flight' &&
        !lead.dead &&
        !lead.back &&
        lead.cover == null &&
        !lead.manual &&
        !lead.receiver &&
        !lead.refuel
      if (following) {
        u.leg = lead.leg
        u.zone = lead.zone
        u.task = (u.role === 'e3' ? '空中预警 · ' : '编队巡航 · ') + zones[u.zone].name
        followWing(u, lead, dt)
        return
      }
      if (dist(u, anchor) < 125) {
        if (u.leg + 1 >= u.tour.length) {
          u.back = true
          return
        }
        u.leg++
        u.zone = u.tour[u.leg]
      }
      goal = zones[u.zone]
      u.task =
        u.role === 'e3'
          ? '空中预警 · ' + goal.name
          : (u.role === 'c130' || u.role === 'uh60' ? '运输航段 ' : '远巡 ') +
            (u.leg + 1) +
            '/4 · ' +
            goal.name
    }
    fly(u, goal, alt, vel, dt)
  }
  enemy(u, dt) {
    const { s } = this,
      r = this.raidIndex.get(u.wing)
    if (u.kind === 'ground') {
      if (u.leaving && u.mode === 'road' && u.end !== r.entry) reverseRoad(u, r.entry)
      if (u.mode === 'exitCross') {
        const gate = u.gate || nodes[r.entry]
        if (move(u, gate, groundPace.cross, dt)) u.gone = true
      } else if (u.mode === 'exitGate') {
        if (move(u, nodes[u.base], 6, dt)) setRoad(u, u.base, r.entry)
      } else if (u.mode === 'road') {
        u.task = r.leave ? '撤离' : u.blocked ? '等待通行' : '纵队行进'
        if (
          !r.leave &&
          r.mission &&
          r.mission !== 'auto' &&
          r.mission !== 'base' &&
          r.goal &&
          dist(u, r.goal) < Math.min(1900, dist(u, fields[u.base]) + 240)
        ) {
          u.mode = 'raid'
          u.task = r.phase
          u.crossCountry = true
          return
        }
        if (moveRoad(this, u, dt)) {
          if (r.leave || u.leaving) u.gone = true
          else {
            u.mode = 'raid'
            u.task = '地面袭扰'
          }
        }
      } else {
        u.crossCountry = true
        const aim = r.mission && r.mission !== 'auto' && r.mission !== 'base' ? r.goal : fields[u.base]
        const p = circle(aim || nodes[u.base], s.t * 0.16 + u.rank, 8 + (u.rank % 5) * 2)
        move(u, p, Math.min(groundPace.cross, Math.max(1, dist(u, p))), dt)
      }
      return
    }
    const field = fields[r.target]
    if (r.leave || u.leaving) {
      const p = u.gate || nodes[r.entry],
        out = point(p.x, p.z)
      if (!u.gate) {
        if (Math.abs(p.z) === Z) out.x += u.rank * 6
        else out.z += u.rank * 6
      }
      fly(u, out, height(u), 18, dt, true)
      if (dist(u, out) < 3) {
        if (Math.abs(p.z) === Z) u.z = p.z
        else u.x = p.x
        u.gone = true
      }
      return
    }
    if (u.dodgeUntil > s.t) {
      fly(u, circle(u, u.h + (u.id % 2 ? 1 : -1), 25), height(u) + 4, 22, dt)
      return
    }
    if (animatePass(this, u, dt)) return
    if (u.role === 'bomber' && u.salvo) {
      const target = salvoTarget(this, u.salvo.target),
        dest = target && (target.center || target)
      if (target && !target.dead && !target.gone && target.hp !== 0 && target.kind !== 'air' && dest) {
        u.task = '俯冲轰炸'
        fly(u, dest, height(u), 16, dt, false, true)
        return
      }
    }
    if (u.bomberEscort) {
      const guard = next(
        s.units.filter((v) => v.enemy && !v.dead && v.wing === r.id && v.role === 'bomber' && v.mode === 'flight'),
        u,
      )
      if (guard) {
        const threat = next(
          s.units.filter(
            (v) =>
              !v.enemy &&
              !v.dead &&
              v.kind === 'air' &&
              v.mode === 'flight' &&
              dist(v, guard) < 420 &&
              dist(v, u) < 620,
          ),
          u,
        )
        if (threat) {
          u.task = '护航拦截'
          if (dist(u, threat) < 55) fly(u, circle(threat, s.t * 0.5 + u.rank, 14), height(u), 16, dt)
          else fly(u, threat, height(u), Math.min(airPace.group, (threat.v || 0) + 16), dt)
          return
        }
        u.task = '轰炸机护航'
        followWing(u, guard, dt)
        return
      }
    }
    const convoy = r.escort && u.role !== 'e3' && u.rank % 3 === 0 && this.byId.get(r.column)
    if (convoy && !convoy.dead && !u.skirmished) {
      u.task = '随队护航'
      fly(u, circle(convoy, s.t * 0.11 + u.rank, 95 + u.rank * 1.5), height(u), 18, dt)
      return
    }
    const guide = u.guide && this.byId.get(u.guide)
    if (guide && !guide.dead && !guide.skirmished && !u.skirmished && !r.arrived) {
      u.task = r.split ? u.group + ' · 编队飞行' : '合编飞行'
      followWing(u, guide, dt)
      return
    }
    let p = field
    u.task = r.phase
    const k = s.t * 0.23 + u.rank * 0.75
    if (u.role === 'e3' && u.branch) {
      u.task = '外围预警'
      p = circle(u.branch, s.t * 0.035, 440)
    } else if (u.branch) {
      u.task = u.group + ' · 分队飞行'
      p = point(u.branch.x + u.rank * 9, u.branch.z + u.rank * 4)
    } else if (u.breakUntil > s.t) {
      p = circle(u.breakAt, k, 20 + (u.rank % 3) * 5)
      u.task = duties[(u.rank + Math.floor(s.t / 4)) % duties.length]
    } else if (r.mission && r.mission !== 'auto' && r.mission !== 'base' && r.goal) {
      p = circle(r.goal, k, 14 + (u.rank % 5) * 3)
    } else if (r.phase === '外围盘旋') p = circle(field, k, 102)
    else if (r.phase === '协同袭扰') {
      p = circle(u.goal || field, k, 22 + u.rank * 4)
      const ally = this.leaders.get(r.id)
      if (u.role !== 'bomber' && u.rank % 2 === 1 && ally && ally !== u && dist(u, ally) > 68) {
        p = ally
        u.task = '编队支援'
      } else if (u.role !== 'bomber' && (r.objective === 'patrol' || u.rank % 2)) {
        const other = this.opponents.get(r.id)
        if (other && !other.dead && dist(other, u) < 92) {
          const phase = (Math.floor(s.t / 3) + u.rank) % 4
          p = circle(other, k, phase === 2 ? 40 : 12)
          u.task = duties[phase]
        }
      }
    } else p = point(field.x + u.rank * 7, field.z + u.rank * 4)
    fly(u, p, height(u) + Math.sin(k) * 3, 15 + Math.sin(k) * 2, dt)
  }
  think() {
    const { s } = this
    waves(this)
    updateControl(this)
    planServices(this)
    s.raids = s.raids.filter((r) => s.units.some((u) => u.enemy && !u.dead && u.wing === r.id))
    const pilots = s.units.filter((u) => !u.enemy && !u.dead && u.mode === 'flight' && !u.back)
    for (const r of s.raids) {
      this.evaluate(r, pilots)
    }
    for (let i = 0; i < fields.length; i++) this.schedule(i, s.bases[i])
    assignWings(this)
    let board
    if (s.units.length > 320) {
      const allies = s.units.filter((u) => !u.enemy && !u.dead && u.mode !== 'waiting' && u.mode !== 'cargo')
      board = { allies, near: neighborhoods(allies) }
    }
    if (s.raids.length) beginActions(this)
    for (const r of s.raids) this.encounter(r, board)
    // Volunteers at maximum readiness reinforce the field itself, leaving
    // at least half the donor's roster for its own area.
    if (s.settings.autoFlight && !s.recall)
      for (const [i, b] of s.bases.entries()) {
        if (b.level !== 5 || b.occupied) continue
        for (const [k, v] of s.bases.entries()) {
          if (i === k || v.occupied || v.threat || v.grounded || v.level === 5) continue
          const roster = this.assigned(k, 'air').filter((u) => u.fast && !u.order)
          const away = roster.filter(
            (u) => !u.back && (u.assignment || (u.cover != null && u.cover !== k)),
          ).length
          const deployed = roster.filter((u) => !u.back && u.cover === i).length
          const need = Math.min((k ? 4 : 10) - deployed, Math.floor(roster.length / 2) - away)
          if (need < 2) continue
          const team = roster.filter((u) => canLaunch(u) && u.readyAt <= s.t).slice(0, need)
          if (team.length < 2) continue
          for (let j = 0; j < team.length; j += 4) this.launch(team.slice(j, j + 4), this.zone(k))
          for (const u of team) u.cover = i
          this.log(fields[k].name + ' · 增派 ' + team.length + ' 架留守 ' + fields[i].name, 'air')
        }
      }
    this.jobs()
    if (
      s.recall &&
      !s.recallComplete &&
      !s.units.some(
        (u) =>
          !u.enemy && !u.dead && !u.order && !u.lift && !u.escort && u.kind === 'air' && u.mode !== 'parked',
      )
    ) {
      s.recallComplete = true
      this.log('全体已回场 · 等待恢复调度', 'ok')
    }
  }
}
