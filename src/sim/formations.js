import { fields, dist, point, nodes, clamp } from './map.js'
import { canLaunch, circle, fly, height, airPace } from './motion.js'

export const wingCapacity = 24
const airborne = (u) => u.mode === 'flight' && !u.dead && !u.back
const staging = new Set(['queued', 'taxi', 'roll', 'climb'])
const roles = { intercept: '航路拦截', chase: '持续追击', exit: '撤离线拦截' }
export const responseName = (role) => roles[role] || roles.intercept

// The animation director supplies one current leg. Sample its upcoming frames,
// including turns at the scripted breaks, instead of reusing a stale map pin.
export function sceneMarker(r, actor, from, now, role, delay = 0) {
  if (actor.kind !== 'air' || role === 'chase') return actor
  const to = r.leave
    ? actor.gate || nodes[r.entry]
    : actor.breakUntil > now
      ? actor.breakAt
      : actor.branch ||
        (r.mission && r.mission !== 'auto' && r.mission !== 'base' && r.goal ? r.goal : fields[r.target])
  const length = dist(actor, to)
  if (length < 90) return actor
  const rate = r.leave ? airPace.exit : airPace.visitor
  const duration = length / rate
  const marker = point(actor.x, actor.z)
  let low = 0,
    high = duration
  for (let sample = 0; sample < 9; sample++) {
    const time = (low + high) / 2
    marker.x = actor.x + ((to.x - actor.x) * time) / duration
    marker.z = actor.z + ((to.z - actor.z) * time) / duration
    if (delay + dist(from, marker) / airPace.group > time) low = time
    else high = time
  }
  const t = Math.min(1, (high + (role === 'exit' ? 0.8 : 0)) / duration)
  return point(actor.x + (to.x - actor.x) * t, actor.z + (to.z - actor.z) * t)
}

function clear(u) {
  if (!u.back && !u.dead) {
    u.cover = u.base
    u.task = '归队留守'
    if (u.order) {
      u.mode = 'inbound'
      u.lastVisit = u.assignment
      delete u.visitUntil
    }
  }
  u.assignment = u.contact = u.rival = u.wing = u.rank = 0
  delete u.engaged
  delete u.burst
  delete u.meet
  delete u.responseRole
  delete u.buddy
}
export function releaseMember(world, u) {
  const team = world.responses.get(u.wing)
  if (team) {
    const i = team.indexOf(u)
    if (i >= 0) team.splice(i, 1)
    if (team.length < 2 && !team[0]?.engaged) {
      world.responses.delete(u.wing)
      for (const v of team) clear(v)
    } else {
      team.forEach((v, rank) => {
        v.rank = rank
      })
      syncContact(team)
    }
  }
  clear(u)
}

// First contact requires a formed wing. Once the encounter starts, breaking
// formation is part of the animation and must not restart the rendezvous.
export function engage(world, u) {
  if (!u.contact || u.engaged || !together(world, u)) return
  for (const v of world.responses.get(u.wing)) {
    if (v.contact === u.contact && airborne(v) && dist(u, v) <= 155) v.engaged = u.assignment
  }
}
export function together(world, u) {
  return (
    !!u.contact &&
    airborne(u) &&
    (u.engaged === u.assignment ||
      world.responses
        .get(u.wing)
        ?.some((v) => v !== u && v.contact === u.contact && airborne(v) && dist(u, v) <= 155))
  )
}
function syncContact(team) {
  let first = null
  let separated = false
  for (const u of team) {
    if (!airborne(u)) {
      u.contact = 0
      continue
    }
    const near =
      u.engaged === u.assignment ||
      team.some((v) => v !== u && airborne(v) && dist(u, v) <= (v.contact && u.contact ? 155 : 46))
    if (!near && u.contact) separated = true
    u.contact = near ? u.assignment : 0
    if (near && !first) first = u
  }
  // Rejoin near the separation, not back at the original departure base.
  if (!first && separated) {
    const flying = team.filter(airborne)
    if (flying.length >= 2) {
      const meet = centerOf(flying)
      for (const u of team) u.meet = meet
    }
  }
  team.lead = first
}
export function updateContacts(world) {
  for (const team of world.responses.values()) syncContact(team)
}

function centerOf(team) {
  return point(
    team.reduce((n, u) => n + u.x, 0) / team.length,
    team.reduce((n, u) => n + u.z, 0) / team.length,
  )
}

function enlist(world, r, team, role, previous) {
  const { s } = world
  const stock = team.filter(canLaunch)
  if (stock.length) world.launch(stock, world.zone(stock[0].base), r.id)
  const veteran = team.find(
    (u) => u.assignment === r.id && !world.responses.has(u.wing) && (u.responseRole || 'intercept') === role,
  )
  const wing = veteran?.wing || ++s.seq
  const old = previous.get(wing)
  // Stable leadership and slot order across dispatch ticks and saved games.
  team.sort(
    (a, b) =>
      Number(!a.contact) - Number(!b.contact) ||
      Number(b.wing === wing) - Number(a.wing === wing) ||
      a.rank - b.rank ||
      a.id - b.id,
  )
  const first = team[0]
  const meet =
    veteran?.meet ||
    (airborne(first) || first.mode === 'inbound'
      ? centerOf(team)
      : point(fields[first.base].x + 120, fields[first.base].z + ((wing % 7) - 3) * 25))
  for (const [rank, u] of team.entries()) {
    if (u.assignment !== r.id) {
      u.rival = 0
      delete u.engaged
      delete u.burst
    }
    if (u.wing !== wing) u.contact = 0
    if (u.mode === 'inbound') {
      u.mode = 'flight'
      delete u.avoidUntil
      u.visitUntil = s.t + (r.leave ? 9 : 35)
    }
    if (u.order && r.leave) u.visitUntil = Math.min(u.visitUntil, s.t + 9)
    Object.assign(u, { assignment: r.id, wing, rank, meet, responseRole: role, cover: u.base })
    delete u.buddy
  }
  world.responses.set(wing, team)
  syncContact(team)
  if (!old || (team.length >= 6 && team.length >= old.length + 3))
    world.log('编队 ' + wing + ' · ' + team.length + ' 架' + responseName(role), 'air')
}

// One shared cast per incident, with a reserve at each station. Score groups
// together to avoid stranding single aircraft or counting visitors twice.
import { outOfService } from './stores.js'
export function assignWings(world) {
  const { s } = world
  const previous = world.responses
  if (!s.raids.length && !previous.size) return
  world.responses = new Map()
  const aircraft = s.units.filter(
    (u) =>
      !u.dead &&
      !u.manual &&
      (!outOfService(u) || u.assignment) &&
      (u.assignment || u.mode !== 'parked' || !s.bases[u.base].occupied) &&
      !u.enemy &&
      u.kind === 'air' &&
      (!u.order || u.mode === 'inbound' || u.assignment) &&
      !u.lift &&
      !u.escort &&
      !u.heli &&
      (u.fast || u.strike),
  )
  for (const u of aircraft)
    if (u.order && u.assignment && s.t >= u.visitUntil) {
      clear(u)
      u.resumeAfter = s.t + 65
    }
  const free = new Set(aircraft.filter((u) => !u.back && !(u.resumeAfter > s.t)))
  const visiting = (u) => u.order || (!u.back && !u.assignment && u.cover != null && u.cover !== u.base)
  const room = s.bases.map((b, i) => {
    const local = aircraft.filter((u) => u.base === i && !u.order)
    const away = local.filter(visiting)
    return Math.max(0, Math.floor(local.length * 0.65) - away.length)
  })
  const waves = s.raids
    .filter((r) => r.report && r.strength > 0)
    .sort((a, b) => Number(a.leave) - Number(b.leave) || Number(b.close) - Number(a.close) || b.air - a.air)
  // Keep participants with the same incident even when the next board
  // refresh sees a different nearest pair, or another incident takes priority.
  const committed = new Map()
  for (const [id, team] of previous) {
    const continuing = team.find((u) => u.assignment)
    if (!continuing) continue
    const r = waves.find((wave) => wave.id === continuing.assignment)
    if (!r || (r.leave && continuing.responseRole === 'intercept')) continue
    const active = team.filter((u) => free.has(u) && u.engaged === r.id && airborne(u))
    if (!active.length) continue
    for (const [rank, u] of active.entries()) {
      free.delete(u)
      if (!u.order) room[u.base] = Math.max(0, room[u.base] - 1)
      u.rank = rank
      const key = r.id + '/' + u.responseRole
      committed.set(key, (committed.get(key) || 0) + 1)
    }
    world.responses.set(id, active)
    syncContact(active)
  }
  for (const r of waves) {
    const foe = s.units.find((u) => u.enemy && u.wing === r.id && !u.dead && u.mode !== 'waiting')
    if (!foe) continue
    r.limit = r.leave ? clamp(Math.ceil(r.strength * 1.6), 4, 32) : clamp(2 * r.air + r.ground, 4, 40)
    const chase = r.leave ? Math.max(2, Math.floor(r.limit / 2)) : 0
    const parts = r.leave
      ? [
          ['chase', chase],
          ['exit', r.limit - chase],
        ]
      : [['intercept', r.limit]]
    for (const [role, limit] of parts) {
      let remaining = limit - (committed.get(r.id + '/' + role) || 0)
      if (remaining < 2) continue
      const options = []
      for (const u of free) {
        const b = s.bases[u.base]
        const same = u.assignment === r.id
        if ((!s.settings.autoFlight || s.recall) && !same) continue
        if (!world.capable(u, r) || (u.order && u.lastVisit === r.id)) continue
        const flying = airborne(u) || u.mode === 'inbound'
        if (
          !flying &&
          (b.grounded ||
            (b.threat && u.base !== r.target) ||
            !(staging.has(u.mode) || (canLaunch(u) && u.readyAt <= s.t)))
        )
          continue
        const delay = flying
          ? 0
          : u.mode === 'climb'
            ? 3
            : u.mode === 'roll'
              ? 8
              : u.mode === 'taxi'
                ? 18
                : 32
        const pin = sceneMarker(r, foe, u, s.t, role, delay)
        const eta = delay + dist(u, pin) / airPace.group - (u.order && dist(u, foe) < 1200 ? 25 : 0)
        const bonus = same ? (u.responseRole === role ? 13 : 4) + (u.contact ? 10 : 0) : 0
        options.push({ u, flying, score: eta - bonus })
      }
      options.sort((a, b) => a.score - b.score || a.u.id - b.u.id)
      for (const seed of options) {
        if (remaining < 2) break
        if (!free.has(seed.u)) continue
        if (!room[seed.u.base] && !visiting(seed.u)) continue
        const team = []
        const cost = room.map(() => 0)
        const maxSize = remaining === wingCapacity + 1 ? wingCapacity - 1 : Math.min(remaining, wingCapacity)
        for (const { u, flying } of options) {
          if (!free.has(u)) continue
          const oldWing = seed.u.assignment === r.id && seed.u.wing === u.wing
          if (flying !== seed.flying && (!oldWing || dist(seed.u, u) > 650)) continue
          if (flying ? dist(seed.u, u) > 1000 : seed.u.base !== u.base) continue
          if (!visiting(u)) {
            if (cost[u.base] >= room[u.base]) continue
            cost[u.base]++
          }
          team.push(u)
          if (team.length === maxSize) break
        }
        if (team.length >= 3 && team.length === remaining - 1) {
          const last = team.pop()
          if (!visiting(last)) cost[last.base]--
        }
        if (team.length < 2) continue
        for (const u of team) free.delete(u)
        for (let i = 0; i < room.length; i++) room[i] -= cost[i]
        remaining -= team.length
        enlist(world, r, team, role, previous)
      }
    }
  }
  for (const u of aircraft) if (u.assignment && !world.responses.get(u.wing)?.includes(u)) clear(u)
}

export function rendezvous(world, u, dt) {
  const team = world.responses.get(u.wing)
  if (!team || (team.length < 2 && !u.engaged)) {
    releaseMember(world, u)
    return false
  }
  if (u.contact && together(world, u)) return false
  u.task = team.length === 2 ? '双机会合' : '编队会合'
  const lead = team.lead
  if (lead && lead !== u && airborne(lead)) {
    if (dist(u, lead) < 140) followWing(u, lead, dt)
    else fly(u, lead, height(u), airPace.group, dt)
  } else {
    const near = dist(u, u.meet) < 38
    const p = near ? circle(u.meet, world.s.t * 0.56 + u.rank * 2.4, 19) : u.meet
    fly(u, p, height(u), near ? 11 : 24, dt)
  }
  return true
}

// Stagger four slots per row for larger formations. Follow the moving slot
// through turns rather than steering every member toward a common point.
export function followWing(u, lead, dt) {
  // A slot belongs to its member, including across turns and save/load.
  if (u.slotLeader !== lead.id) {
    u.slotLeader = lead.id
    u.flightSlot = Math.max(0, u.rank - (u.rank > lead.rank ? 1 : 0))
  }
  const index = u.flightSlot
  const row = 1 + Math.floor(index / 4)
  const side = (index % 2 ? -1 : 1) * (1 + (index % 4 >= 2 ? 1 : 0) + (row % 2 ? 0 : 0.5))
  const c = Math.cos(lead.h),
    sn = Math.sin(lead.h)
  const back = row * 12 + (Math.abs(side) > 1.5 ? 5 : 0)
  const x = lead.x - c * back - sn * side * 11,
    z = lead.z - sn * back + c * side * 11
  const vx = c * lead.v + (x - u.x) * 0.92,
    vz = sn * lead.v + (z - u.z) * 0.92
  // Limit closing speed so a late arrival can brake before its assigned row.
  const gap = Math.hypot(x - u.x, z - u.z)
  const limit = u.enemy ? lead.v + Math.sqrt(18 * gap) : 135
  const v = Math.min(135, limit, Math.max(8, Math.hypot(vx, vz)))
  fly(u, point(u.x + vx, u.z + vz), lead.y + (row % 4) * 2.2, v, dt, false, true)
}
