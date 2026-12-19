import { updateDrops } from './drops.js'
import { couple } from './docking.js'
export { boom, socket, aircraftScale } from './docking.js'
import { initSupport, doors, serviceMove, progress } from './support.js'
import { provision, consume } from './stores.js'
import { Traffic } from './streets.js'
import { issue, manualMove } from './orders.js'
export { progress, issue }
export { outerLane, eastTaxi } from './map.js'
export { commandsFor } from './orders.js'
import {
  sections,
  groundPace,
  roadCost,
  fields,
  defensePostRole,
  labels,
  layout,
  itineraries,
  route,
  levels,
  roads,
  zones,
  nodes,
  dist,
  point,
  X,
  Z,
  clamp,
} from './map.js'
import { airborne, canLaunch, canLand, moveAir, moveGround, setRoad, slotPos } from './motion.js'
import { updateContacts, together, wingCapacity } from './formations.js'
import { updatePulses } from './pulses.js'
import { profile } from './theater.js'
import { stepBeats, beginActions } from './beats.js'
import { AirTraffic } from './traffic.js'
import { sequenceRunways } from './runways.js'
import { Director, raidNames } from './director.js'
export { exportable } from './regional.js'
export { space, types, levelsOfPressure } from './campaign.js'
export { profile, sides, coverage } from './theater.js'
export { responseName } from './formations.js'
export { objectives } from './director.js'
export { carrierType, liftNames } from './airlift.js'
export {
  sections,
  fields,
  layout,
  levels,
  roads,
  zones,
  nodes,
  labels,
  X,
  Z,
  raidNames,
  airborne,
  canLaunch,
  canLand,
}
const airnames = [
  'LARK',
  'KITE',
  'ECHO',
  'LYNX',
  'IRIS',
  'WIND',
  'DUSK',
  'MIST',
  'HALO',
  'JAY',
  'BEAR',
  'HAWK',
]
const modes = {
  cross: '越野直达',
  boarding: '前往装载区',
  loading: '等待装载',
  cargo: '机舱内',
  round: '物资转运',
  queued: '启动中',
  taxi: '滑行出场',
  roll: '起飞滑跑',
  climb: '爬升',
  home: '请求返航',
  approach: '进近',
  taxiIn: '滑回机位',
  final: '降落',
  inbound: '前往基地',
  job: '赶往现场',
  repair: '现场抢修',
  return: '收队',
  assemble: '集结',
  gate: '前往路口',
  parking: '驶往岗位',
  wreck: '残骸',
  fall: '坠落',
}
export const saveVersion = 5
export const strength = [
  { air: 76, ground: 52 },
  ...Array.from({ length: 4 }, () => ({ air: 10, ground: 9 })),
]
export class Region extends Director {
  constructor(settings, saved = null, seed = 3701) {
    super()
    this.streets = new Traffic()
    this.airTraffic = new AirTraffic()
    this.effects = []
    this.leaders = new Map()
    this.responses = new Map()
    this.opponents = new Map()
    this.byId = new Map()
    this.raidIndex = new Map()
    if (saved && saved.version !== saveVersion) throw Error('incompatible save')
    this.s = saved || {
      version: saveVersion,
      seq: 0,
      t: 0,
      seed,
      next: 85,
      decision: 0,
      bases: [],
      health: sections.map(() => 2),
      sites: [],
      jobs: {},
      units: [],
      orders: [],
      raids: [],
      lost: [],
      settings,
      events: [],
      arrived: { air: 0, ground: 0 },
      casualties: { air: 0, ground: 0 },
      transitLoss: 0,
      recall: false,
    }
    const { s } = this
    s.pulses ??= []
    s.clips ??= []
    if (saved && !(s.serviceVersion >= 4)) {
      for (const p of s.sites) {
        const site = layout[p.base]?.sites.find((q) => q.id === p.id)
        if (site) Object.assign(p, { kind: site.kind, x: site.x, z: site.z })
      }
    }
    if (saved) {
      for (const L of layout)
        for (const site of L.sites) if (!s.sites.some((p) => p.id === site.id)) s.sites.push({ ...site })
      if (s.health.length < sections.length) {
        for (const u of s.units)
          if (u.mode === 'waiting') {
            const p = nodes[u.entry]
            if (Math.abs(p.x) === X) u.x = p.x
            else u.z = p.z
          }
      }
      for (const u of s.units)
        if (u.contact && !u.assignment) {
          u.contact = 0
          u.rival = 0
          if (!u.enemy) u.cover = u.base
        }
      while (s.health.length < sections.length) s.health.push(2)
      s.settings = { ...settings, ...s.settings }
      // Existing apron guards drive to their new posts. Service and
      // player orders retain priority, and all later returns use slotPos.
      const revision = s.fleetRevision ?? 0
      if (revision < 3) {
        for (const u of s.units) {
          if (u.enemy || u.dead || u.staff || u.escort || u.order || u.manual || u.kind !== 'ground') continue
          const moved = u.base === 0 ? revision < 2 && u.slot === 3 : u.slot === 0 || u.slot === 1
          if (moved && u.mode === 'idle' && dist(u, slotPos(u)) > 0.5) u.mode = 'parking'
        }
      }
      if (!s.fleetRevision)
        for (const u of s.units) {
          if (!u.dead && !u.enemy && !u.order && u.role === 'shield' && [2, 9, 15].includes(u.slot)) {
            u.role = 'flak'
            u.name = labels.flak + ' ' + u.id
          }
        }
    }
    if (!saved) {
      for (const [i, L] of layout.entries()) {
        const goal = { ...strength[i] }
        s.bases.push({
          goal,
          threat: 0,
          level: 0,
          floor: 0,
          hold: 0,
          next: 3 + i * 6,
          cool: 0,
          taken: {},
          taxi: {},
        })
        s.sites.push(...L.sites.map((p) => ({ ...p })))
        const group = i
          ? ['f16', 'f35', 'a10', 'f15', 'f22', 'f16', 'a10', 'f35']
          : [
              'f16',
              'f15',
              'f35',
              'f22',
              'a10',
              'f15',
              'f16',
              'e3',
              'kc46',
              'c130',
              'c17',
              'f16',
              'f15',
              'mq9',
              'f35',
              'f22',
              'a10',
              'f16',
              'f15',
              'f22',
              'a10',
              'f16',
              'f35',
              'f15',
            ]
        if (!i)
          while (group.length < 50) group.push(['f16', 'a10', 'f22', 'f35', 'f15', 'f16'][group.length % 6])
        else group.push('c130')
        group.forEach((role, k) => this.make(i, 'air', !i && k >= 39 ? k + 6 : k, role))
        for (let j = 0; j < (i ? 1 : 10); j++)
          this.make(i, 'air', (i ? 14 : 63) + j, ['uh60', 'ah64', 'uh1'][j % 3])
        if (!i) {
          for (const [j, role] of [
            'c17',
            'c130',
            'c17',
            'e3',
            'kc46',
            'f15',
            'f22',
            'f35',
            'a10',
            'f16',
            'f15',
            'f35',
          ].entries())
            this.make(0, 'air', 75 + j, role)
          for (let j = 0; j < 4; j++) this.make(0, 'air', 91 + j, 'uh60')
        }
        for (let j = 0; j < goal.ground; j++)
          this.make(
            i,
            'ground',
            j,
            j < L.posts
              ? defensePostRole(i, j)
              : ['engineer', 'shield', 'truck', 'guard', 'engineer', 'flak', 'truck', 'guard'][
                  (j - L.posts) % 8
                ],
          )
        const wing = ++s.seq
        this.assigned(i, 'air')
          .slice(0, 2)
          .forEach((u, k) => {
            const tour = itineraries[i][0],
              zone = tour[0],
              p = i ? point(fields[i].x * 1.12, fields[i].z * 1.15) : point(-18, 23)
            Object.assign(u, {
              mode: 'flight',
              wing,
              rank: k,
              x: p.x + k * 6,
              z: p.z + k * 5,
              h: i ? 0.2 : 2.5,
              y: 14 + k,
              since: 0,
              duration: 300 + i * 8,
              task: '航路巡逻',
              zone,
              tour,
              leg: 0,
            })
          })
      }
      this.log('松岭六条跑道就绪 · 北翼运输区开放', 'ok')
      this.log('五座基地联网 · 5 支远巡编队在空', 'air')
    }
    initSupport(this)
    s.fleetRevision = 3
    this.reindex()
    beginActions(this)
  }
  rand() {
    return (this.s.seed = (this.s.seed * 16807) % 2147483647) / 2147483647
  }
  log(text, tone = 'info', toast = false) {
    const s = this.s
    const event = { id: ++s.seq, text, tone, t: s.t }
    s.events.unshift(event)
    if (s.events.length > 90) s.events.pop()
    if (toast) this.toast = event
  }
  fx(type, p, q = p) {
    if (this.effects.length >= 96) return
    const effect = {
      type,
      source: p.id,
      target: q.id,
      x: p.x,
      y: p.y || 0.5,
      z: p.z,
      to: point(q.x, q.z, q.y || 0.5),
    }
    this.effects.push(effect)
    return effect
  }
  make(base, kind, slot, role, enemy = false) {
    const { s } = this,
      id = ++s.seq,
      air = kind === 'air'
    const heli = ['uh1', 'uh60', 'ah64'].includes(role)
    const name = enemy
      ? (air ? 'RED ' : '赤队 ') + id
      : air
        ? airnames[id % airnames.length] + ' ' + id
        : labels[role] + ' ' + id
    const u = {
      id,
      name,
      base,
      kind,
      slot,
      enemy,
      role,
      heli,
      hp: 100,
      rank: 0,
      task: '轮值',
      bank: 0,
      order: 0,
      wing: 0,
      contact: 0,
      zone: 0,
      fast: ['f16', 'f15', 'f35', 'f22', 'a10'].includes(role),
      strike: ['a10', 'f35', 'ah64', 'mq9', 'f15'].includes(role),
      mode: air ? 'parked' : 'idle',
      readyAt: 0,
      flown: 0,
      cool: 0,
      v: 0,
      h: air && !heli ? -Math.PI / 2 : 0,
      reserve: (role === 'shield' || role === 'flak') && slot >= layout[base].posts,
    }
    const p = slotPos(u)
    Object.assign(u, point(p.x, p.z))
    provision(u)
    s.units.push(u)
    return u
  }
  status(u) {
    if (!u.dead && (u.service || u.waitFor)) return progress(u).text
    if (!u.dead && u.fuel === 0) return '燃油耗尽'
    if (u.manual && !u.dead) return u.manual.text
    if ((u.refuel || u.receiver || (u.staff && u.mode === 'idle')) && !u.dead) return u.task
    if (u.leaving && !u.dead) return '撤离'
    if (u.reactingUntil > this.s.t && !u.dead) return u.reaction
    if (u.relief && u.kind === 'air' && !u.dead) return u.task
    if (u.lift || u.avoidUntil > this.s.t || u.trackingUntil > this.s.t) return u.task
    if (u.mode === 'road' && u.offroad) return '越野通行'
    if (u.mode === 'road' && u.slow) return '路面受损 · 减速'
    if (u.mode === 'road' && u.escort)
      return u.blocked ? '等待抢修' : u.end === u.entry ? '护送返程' : '随队保障'
    if (u.mode === 'road')
      return u.blocked
        ? '等待抢修'
        : u.enemy
          ? u.task
          : u.detour
            ? '绕行中'
            : u.external
              ? '增援途中'
              : '跨站调动'
    if (u.mode === 'parked') return u.readyAt > this.s.t ? '地勤保障' : u.standby ? '快速待命' : '待命'
    return modes[u.mode] || u.task
  }
  reindex() {
    const { s } = this
    this.responses.clear()
    this.leaders.clear()
    this.opponents.clear()
    this.byId.clear()
    this.raidIndex.clear()
    this.traffic = []
    for (const r of s.raids) this.raidIndex.set(r.id, r)
    for (const u of s.units) {
      if (u.dead || u.mode === 'waiting') continue
      this.byId.set(u.id, u)
      if (u.assignment) {
        if (!this.responses.has(u.wing)) this.responses.set(u.wing, [])
        this.responses.get(u.wing).push(u)
      }
      if (
        ['taxi', 'roll', 'taxiIn', 'liftRoll', 'loadTaxi', 'road', 'approach', 'liftFinal', 'final'].includes(
          u.mode,
        )
      )
        this.traffic.push(u)
      if (u.contact && u.mode === 'flight') this.opponents.set(u.contact, u)
      if (
        u.wing &&
        u.mode === 'flight' &&
        (!this.leaders.has(u.wing) || this.leaders.get(u.wing).rank > u.rank)
      )
        this.leaders.set(u.wing, u)
    }
    for (const team of this.responses.values()) team.sort((a, b) => a.rank - b.rank)
    updateContacts(this)
  }
  step(dt) {
    const { s } = this
    s.t += dt
    if (s.t >= s.decision) {
      s.decision += 1
      this.reindex()
      this.think()
      this.reindex()
      sequenceRunways(this)
    }
    this.airTraffic.begin(s.units)
    this.streets.begin(s.units)
    for (const u of s.units) {
      if (u.dead) {
        if (u.mode === 'fall') {
          u.dive += dt * 8
          u.y = Math.max(0, u.y - u.dive * dt)
          u.bank += dt * 3
          u.x = clamp(u.x + Math.cos(u.h) * u.v * dt * 0.6, -X, X)
          u.z = clamp(u.z + Math.sin(u.h) * u.v * dt * 0.6, -Z, Z)
          if (!u.y) {
            this.fx('hit', u)
            u.mode = 'wreck'
          }
        }
        if (s.t > u.expires) u.gone = true
        continue
      }
      if (u.mode === 'waiting') {
        if (u.at > s.t || (u.kind === 'ground' && !this.streets.admit(u))) continue
        if (u.kind === 'air') u.mode = u.lift ? 'liftCruise' : u.enemy ? 'flight' : 'inbound'
        else if (u.crossCountry) u.mode = 'raid'
        else setRoad(u, u.entry, u.base)
      }
      if (u.mode === 'assemble' && s.t >= u.at) u.mode = 'gate'
      const oldY = u.y,
        x = u.x,
        z = u.z
      if (u.fuel <= 0 && !u.service) {
        if ((u.kind === 'air' && (u.y > 0 || u.lift)) || u.enemy || u.external || u.order) {
          this.loss(u)
          continue
        }
        if (u.kind === 'ground') {
          if (u.job) {
            delete s.jobs[u.job]
            delete u.job
          }
          u.mode = 'idle'
          u.needHome = true
          delete u.manual
        }
        continue
      }
      if (serviceMove(this, u, dt) || manualMove(this, u, dt)) u.bank *= Math.exp(-dt * 2)
      else if (u.enemy) this.enemy(u, dt)
      else if (u.kind === 'air') moveAir(this, u, dt)
      else moveGround(this, u, dt)
      if (u.kind === 'air') {
        u.vx = (u.x - x) / dt
        u.vy = (u.y - oldY) / dt
        u.vz = (u.z - z) / dt
      }
      consume(u, x, z, dt)
      if (u.kind === 'air' && !u.burst)
        u.pitch = (u.pitch || 0) * 0.75 + 0.25 * Math.atan2(u.y - oldY, Math.max(5, u.v) * dt)
    }
    doors(this, dt)
    this.airTraffic.resolve(this, dt)
    couple(this, dt)
    updateContacts(this)
    stepBeats(this, dt)
    updatePulses(this, dt)
    updateDrops(this, dt)
    if (s.units.some((u) => u.gone)) s.units = s.units.filter((u) => !u.gone)
  }
  travel(a, b) {
    return route(a, b, this.s.health).length / groundPace.road
  }
  orderInfo(o) {
    const { s } = this
    const units = s.units.filter((u) => u.order === o.id)
    const transport = o.transport && units.some((g) => g.carrier) && s.units.find((u) => u.id === o.transport)
    const remaining = transport
      ? [this.liftETA(transport)]
      : units.map((u) => {
          const delay = Math.max(0, (u.at || 0) - s.t)
          if (u.kind === 'air')
            return (
              delay +
              Math.max(0, (u.visitUntil || u.avoidUntil || 0) - s.t) +
              Math.max(0, (dist(u, fields[o.base]) - 82) / ((u.heli ? 76 : 110) * profile(u).pace) + 4) +
              (u.dest != null ? 24 : 0)
            )
          if (u.mode === 'waiting') return delay + this.travel(u.entry, o.base) / profile(u).pace
          if (u.mode === 'cross') return dist(u, nodes[o.base]) / groundPace.cross
          if (u.cross)
            return delay + dist(u, nodes[u.base]) / 6 + dist(nodes[u.base], nodes[o.base]) / groundPace.cross
          if (u.mode === 'gate' || u.mode === 'assemble')
            return delay + dist(u, nodes[u.base]) / 6 + this.travel(u.base, o.base) / profile(u).pace
          if (u.road < 0) return this.travel(u.node, o.base) / profile(u).pace
          const r = roads[u.road]
          return (
            (roadCost(r, s.health, u.dir === 1 ? u.s : 0, u.dir === 1 ? r.length : u.s) / groundPace.road +
              this.travel(u.dir === 1 ? r.b : r.a, o.base)) /
            profile(u).pace
          )
        })
    return {
      ...o,
      count: units.length,
      seconds: Math.ceil(Math.max(0, ...remaining)),
      members: [...(transport ? [transport.id] : []), ...units.map((u) => u.id)],
    }
  }
  validate() {
    const { s } = this
    for (const [i, b] of s.bases.entries())
      for (const kind of ['air', 'ground']) {
        if (b.goal[kind] < 0 || b.goal[kind] > (kind === 'air' ? layout[i].stands : layout[i].pads).length)
          throw Error('invalid target strength')
      }
    for (const kind of ['air', 'ground']) {
      const count = s.units.filter(
        (u) => !u.dead && !u.enemy && !u.external && !u.staff && u.kind === kind,
      ).length
      if (count !== strength.reduce((n, b) => n + b[kind], 0) + s.arrived[kind] - s.casualties[kind])
        throw Error('ledger mismatch ' + kind + ' ' + count)
    }
    const slots = new Set()
    for (const u of s.units) {
      if (
        (u.role === 'bomber' && (!Number.isInteger(u.bombs) || u.bombs < 0 || u.bombs > u.maxBombs)) ||
        !Number.isFinite(u.fuel + u.rounds + u.arcs + u.stock) ||
        u.fuel < -0.0001 ||
        u.rounds < -0.0001 ||
        u.arcs < -0.0001 ||
        u.stock < -0.0001 ||
        u.fuel > u.tank + 0.01 ||
        u.arcs > u.maxArcs + 0.01 ||
        u.rounds > u.maxRounds + 0.01 ||
        u.stock > u.capacity + 0.01
      )
        throw Error('invalid resources ' + u.id)
      if (!(Math.abs(u.x) <= X && Math.abs(u.z) <= Z && Number.isFinite(u.y + u.h)))
        throw Error('off map ' + JSON.stringify(u))
      if (u.dead || u.enemy || u.escort || u.staff) continue
      if (u.assignment || u.contact) {
        const wing = this.responses.get(u.wing)
        if (
          !wing ||
          (wing.length < 2 && u.engaged !== u.assignment) ||
          wing.length > wingCapacity ||
          !wing.includes(u) ||
          wing.some((v) => v.assignment !== u.assignment || v.responseRole !== u.responseRole) ||
          (u.contact && (u.contact !== u.assignment || !together(this, u)))
        )
          throw Error('invalid response ' + u.id)
      }
      for (const [b, k] of [
        [u.base, u.slot],
        [u.dest, u.nextSlot],
      ]) {
        if (b == null) continue
        const key = [u.kind, b, k].join('/')
        if (slots.has(key)) throw Error('duplicate home ' + key)
        slots.add(key)
      }
    }
    for (const [id, uid] of Object.entries(s.jobs)) {
      if (!s.units.some((g) => !g.dead && g.id === uid && g.job === id)) throw Error('unowned job ' + id)
    }
    for (const u of s.units) {
      if (
        !u.dead &&
        u.carrier &&
        !s.units.some((a) => !a.dead && a.id === u.carrier && a.lift?.id === u.order)
      )
        throw Error('orphaned cargo')
    }
    for (const o of s.orders)
      if (o.total !== o.arrived + o.lost + s.units.filter((u) => u.order === o.id).length)
        throw Error('order mismatch')
    return { t: s.t, active: s.units.length }
  }
}
