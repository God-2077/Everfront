import { clamp, dist, point, X, Z } from './map.js'
import { canLaunch, fly, height, move, circle } from './motion.js'
import { releaseMember } from './formations.js'
import { withdrawal } from './campaign.js'
import { animatePass } from './pulses.js'
import { outOfService } from './stores.js'
const labels = {
  move: '前往指定位置',
  patrol: '区域巡逻',
  intercept: '拦截',
  chase: '追击',
  return: '返航',
  retreat: '撤退',
  repair: '维修',
  supply: '补给',
  auto: '自主调度',
}
const airBomberActions = ['move', 'retreat', 'return', 'auto']
const airSupportActions = ['move', 'retreat', 'return', 'auto']
const airCombatActions = ['move', 'patrol', 'intercept', 'chase', 'retreat', 'return', 'repair', 'supply', 'auto']
const groundCombatActions = ['move', 'patrol', 'chase', 'retreat', 'return', 'repair', 'supply', 'auto']
const groundFlakActions = ['move', 'patrol', 'retreat', 'return', 'repair', 'supply', 'auto']
const groundLogisticsActions = ['move', 'patrol', 'retreat', 'return', 'auto']
const airSupportRoles = ['e3', 'kc46', 'c130', 'c17', 'uh60', 'uh1']
const staffRoles = ['fueler', 'ammo', 'maint']
const groundCombatRoles = ['guard', 'shield']
export function availableActions(u) {
  if (!u || u.dead || u.gone || u.staff || u.role === 'battery' || staffRoles.includes(u.role)) return []
  if (u.kind === 'air') {
    if (u.role === 'bomber') return airBomberActions
    if (airSupportRoles.includes(u.role)) return airSupportActions
    return airCombatActions
  }
  if (groundCombatRoles.includes(u.role)) return groundCombatActions
  if (u.role === 'flak') return groundFlakActions
  if (u.role === 'truck' || u.role === 'engineer') return groundLogisticsActions
  return ['move', 'return', 'auto']
}
function clear(w, u) {
  if (!u.manual) return
  delete u.manual
  if (u.enemy) {
    if (u.kind === 'ground') u.mode = w.raidIndex.get(u.wing)?.leave ? 'exitCross' : 'raid'
  } else if (u.kind === 'ground') u.mode = u.staff ? 'returnStaff' : 'parking'
  else if (u.mode === 'flight') {
    u.since = w.s.t
    u.tour = w.zone(u.base)
    u.leg = 0
    u.zone = u.tour[0]
    u.duration = 210
    u.wing = ++w.s.seq
  }
}
export function issue(w, ids, action, p, target) {
  if (!Object.hasOwn(labels, action) || !Array.isArray(ids)) return 0
  const pointOrder = action === 'move' || action === 'patrol',
    track = action === 'intercept' || action === 'chase'
  if (pointOrder && !Number.isFinite(p?.x + p?.z)) return 0
  const t = w.byId.get(target)
  const selected = new Set(ids)
  const group = w.s.units.filter(
    (u) =>
      selected.has(u.id) &&
      availableActions(u).includes(action) &&
      !u.dead &&
      !u.gone &&
      !u.order &&
      !u.lift &&
      !u.job &&
      !u.escort &&
      !u.carrier &&
      !['waiting', 'cargo'].includes(u.mode) &&
      (!track || (t && !t.dead && t.enemy !== u.enemy)),
  )
  const eligible = group.filter(
    (v) =>
      !v.enemy &&
      v.kind === 'air' &&
      !v.back &&
      !outOfService(v) &&
      ['flight', 'parked', 'queued', 'taxi', 'roll', 'climb'].includes(v.mode) &&
      !(w.s.bases[v.base].occupied && v.mode === 'parked'),
  )
  const wings = Array.from({ length: Math.ceil(eligible.length / 24) }, () => ++w.s.seq)
  let n = 0
  for (const u of group) {
    const air = u.kind === 'air'
    if (action === 'auto') {
      clear(w, u)
      if (!u.enemy && u.mode === 'home' && u.manualReturn && !u.needHome && !w.s.recall && u.tour) {
        u.mode = 'flight'
        u.since = w.s.t
        u.duration = 215
        u.wing = ++w.s.seq
        u.cover = null
      }
      if (!u.service && !u.waitFor && !u.needHome) {
        if (u.mode === 'flight') u.back = false
        u.leaving = false
        u.manualReturn = false
        if (u.enemy && u.kind === 'ground' && !w.raidIndex.get(u.wing)?.leave) u.mode = 'raid'
      }
      n++
      continue
    }
    if (u.service || u.waitFor || u.refuel || u.receiver) continue
    if (!track && !pointOrder) {
      clear(w, u)
      if (action === 'repair' || action === 'supply') u.needHome = !u.enemy
      if (u.enemy) withdrawal(w, u)
      else if (air && u.mode !== 'parked') w.recall(u)
      else if (!air) u.mode = u.staff ? 'returnStaff' : 'parking'
      n++
      continue
    }
    if (
      (!u.enemy && w.s.bases[u.base].occupied && u.mode === 'parked') ||
      outOfService(u) ||
      u.leaving ||
      (u.enemy && w.raidIndex.get(u.wing)?.leave)
    )
      continue
    if (air && (!['flight', 'parked', 'queued', 'taxi', 'roll', 'climb'].includes(u.mode) || u.back)) continue
    if (air && action === 'intercept' && !u.enemy && eligible.length < 2) continue
    if (u.assignment) releaseMember(w, u)
    if (canLaunch(u)) w.launch([u], w.zone(u.base))
    const radius = Math.sqrt(n) * (air ? 9 : 5.2),
      dx = Math.cos(n * 2.4) * radius,
      dz = Math.sin(n * 2.4) * radius
    const to = point(clamp((t || p).x + dx, 3 - X, X - 3), clamp((t || p).z + dz, 3 - Z, Z - 3))
    if (!air) {
      u.mode = u.enemy ? 'raid' : 'idle'
      if (u.enemy) u.crossCountry = true
    }
    if (!u.enemy && air) {
      const index = eligible.indexOf(u)
      u.wing = wings[index % wings.length]
      u.rank = Math.floor(index / wings.length)
      u.cover = null
    }
    u.manual = {
      text: labels[action],
      action,
      to,
      dx,
      dz,
      target: track ? target : null,
      at: w.s.t,
      radius: clamp(p?.radius || 180, 40, 2600),
    }
    u.task = u.manual.text
    n++
  }
  w.log(
    labels[action] + ' · ' + n + ' 个单位' + (n < ids.length ? ' · 其余单位忙碌或不符合条件' : ''),
    n ? 'air' : 'warn',
    true,
  )
  return n
}
export function manualMove(w, u, dt) {
  const m = u.manual
  if (!m) return false
  const air = u.kind === 'air'
  if (u.back || u.leaving || (u.enemy && w.raidIndex.get(u.wing)?.leave)) {
    delete u.manual
    return false
  }
  if (air && u.mode !== 'flight') return false
  const t = w.byId.get(m.target)
  if (m.target && (!t || t.dead || t.gone)) {
    clear(w, u)
    return true
  }
  if (air && u.burst && animatePass(w, u, dt)) return true
  if (t) {
    if (!u.enemy && air && m.action === 'intercept' && !m.joined) {
      const peer = w.s.units.find(
        (v) => v !== u && !v.dead && v.wing === u.wing && v.manual?.target === m.target,
      )
      if (!peer) {
        clear(w, u)
        return true
      }
      if (peer.mode !== 'flight' || dist(u, peer) > 210) {
        m.text = '编队会合'
        fly(u, circle(peer, w.s.t * 0.25, 42), height(u), 16, dt)
        return true
      }
      m.joined = true
      peer.manual.joined = true
      m.text = peer.manual.text = '编队拦截'
    }
    const offset = m.action === 'intercept' ? Math.min(dist(t, u) * 0.18, 155) : 0
    m.to = point(t.x + m.dx + Math.cos(t.h) * offset, t.z + m.dz + Math.sin(t.h) * offset)
  }
  let dest = m.to
  if (m.action === 'patrol' && (m.arrived || dist(u, dest) < m.radius)) {
    m.arrived = true
    dest = circle(m.to, ((w.s.t - m.at) * (air ? 24 : 5)) / m.radius, m.radius)
  }
  if (air) {
    if (m.action === 'move' && (m.arrived || dist(u, dest) < 55)) {
      m.arrived = true
      dest = circle(m.to, (w.s.t - m.at) * 0.33, 60)
    }
    fly(u, dest, height(u), dist(u, dest) > 480 ? 80 : 19, dt)
  } else if (move(u, dest, 9, dt)) {
    m.arrived = true
    u.v = 0
  }
  return true
}
