import { fields, point, dist, clamp, X, Z, sections } from './map.js'
import { spend, empty } from './stores.js'
import { profile } from './theater.js'
import { beginBurst } from './pulses.js'
import { airborne } from './motion.js'

// Reserve animation slots per game actor, across incidents. Rebuilding
// from the running actions also handles loads and disappearing units.
const groundedAir = (u) =>
  !!u && u.kind === 'air' && !u.dead && !u.gone && u.mode !== 'waiting' && u.mode !== 'cargo' && !airborne(u)

export function beginActions(w) {
  w.actions = new Map()
  for (const c of w.s.clips) {
    if (c.when > w.s.t) addAction(w, c.target, c.source, w.byId.get(c.source)?.role)
  }
  for (const u of w.s.units) {
    if (u.dead || u.gone) continue
    if (u.burst) addAction(w, u.burst.target, u.id, u.role)
    else if (u.track && u.trackingUntil > w.s.t && !(u.cool > w.s.t)) addAction(w, u.track, u.id, u.role)
  }
  for (const u of w.s.sites)
    if (u.hp && u.track && u.trackingUntil > w.s.t && !(u.cool > w.s.t)) addAction(w, u.track, u.id, u.role)
}
function addAction(w, id, source, role) {
  if (!w.actions || id == null) return
  let row = w.actions.get(id)
  if (!row) w.actions.set(id, (row = new Map()))
  row.set(source, role)
}
export function availableAction(w, u, t) {
  if (!t) return false
  const row = w.actions?.get(t.id)
  if (!row || row.has(u.id)) return true
  if (row.size >= 3) return false
  return u.role !== 'flak' || row.size < 2 || ![...row.values()].every((role) => role === 'flak')
}
export function bookAction(w, u, t) {
  if (!availableAction(w, u, t)) return false
  addAction(w, t.id, u.id, u.role)
  return true
}

// Bounded arcade animation events. The result uses fictional game rolls,
// independent of the camera, and is applied when the animation ends.
export function castArc(world, u, t, power) {
  const { s } = world
  if (u.role === 'bomber') return false
  if (!availableAction(world, u, t)) return false
  if (!spend(u, u.role === 'guard' ? 'rounds' : 'arcs')) return false
  bookAction(world, u, t)
  const dest = t.center || t
  const d = dist(u, dest)
  const actor = u.kind === 'air'
  const close = d < 65
  const fx = world.fx('arc', u, dest)
  const duration = 0.58 + Math.min(1.28, d / 125)
  const delay = 0.16 + world.rand() * 0.19
  const reaction = t.kind === 'air' && t.mode === 'flight' && t.role !== 'e3'
  const roll = reaction ? world.rand() : 1
  const blocked = roll < (close ? 0.36 : 0.28)
  const split = blocked && !close
  const clip = {
    source: u.id,
    target: t.id,
    when: s.t + duration,
    reactAt: s.t + delay,
    outcome: blocked ? (split ? 'split' : 'evade') : world.rand() < power ? 'hit' : 'miss',
    reaction,
    response: roll < 0.64 ? (close ? 'evade' : 'split') : null,
    air: actor,
    beat: profile(u).style,
    h: actor ? u.h : (u.mount ?? u.h ?? 0),
    pitch: actor ? u.pitch || 0 : u.tilt || 0,
  }
  s.clips.push(clip)
  if (fx)
    Object.assign(fx, { ...clip, duration, delay, type: split ? 'intercept' : 'arc', y: actor ? u.y : 1.45 })
  return true
}
const BOMB_G = 18
export function castBomb(world, u, t, power) {
  const { s } = world
  if (!t || !t.id || u.role !== 'bomber' || t.kind === 'air') return false
  const dest = t.center || t
  const actor = u.kind === 'air'
  const targetY = 0.25
  const fall = Math.sqrt((2 * Math.max(1, u.y + 0.15 - targetY)) / BOMB_G)
  const rd = 0.06 + world.rand() * 0.05
  const relX = u.x + Math.cos(u.h) * (u.v || 0) * rd
  const relZ = u.z + Math.sin(u.h) * (u.v || 0) * rd
  let aimX = dest.x
  let aimZ = dest.z
  if (t.kind === 'ground' && t.v > 0 && Number.isFinite(t.h)) {
    aimX += Math.cos(t.h) * t.v * (rd + fall)
    aimZ += Math.sin(t.h) * t.v * (rd + fall)
  }
  const dx = aimX - u.x
  const dz = aimZ - u.z
  const along = dx * Math.cos(u.h) + dz * Math.sin(u.h)
  const lateral = Math.abs(-dx * Math.sin(u.h) + dz * Math.cos(u.h))
  if (!(along > 4 && lateral < Math.max(18, along * 0.55))) return false
  if (!availableAction(world, u, t)) return false
  if (!spend(u, 'bombs')) return false
  bookAction(world, u, t)
  const outcome = world.rand() < (t.kind === 'ground' ? 0.66 : 0.82) ? 'hit' : 'miss'
  let toX = aimX
  let toZ = aimZ
  if (outcome !== 'hit') {
    const hx = aimX - relX
    const hz = aimZ - relZ
    const hl = Math.hypot(hx, hz) || 1
    const side = world.rand() < 0.5 ? -1 : 1
    const off = 8 + world.rand() * 12
    toX += (-hz / hl) * off * side
    toZ += (hx / hl) * off * side
  }
  const relY = u.y + 0.15
  const when = s.t + rd + fall
  const from = { x: relX, y: relY, z: relZ }
  const v = { x: (toX - relX) / fall, y: 0, z: (toZ - relZ) / fall }
  const to = { x: toX, y: targetY, z: toZ }
  const clip = {
    source: u.id,
    target: t.id,
    when,
    bomb: true,
    outcome,
    air: actor,
    beat: '俯冲轰炸',
    h: actor ? u.h : (u.mount ?? u.h ?? 0),
    pitch: actor ? u.pitch || 0 : u.tilt || 0,
    delay: rd,
    duration: fall,
    from,
    v,
    g: BOMB_G,
    to,
  }
  s.clips.push(clip)
  const fx = world.fx('bomb', u, dest)
  if (fx)
    Object.assign(fx, {
      ...clip,
      type: 'bomb',
      duration: fall,
      delay: rd,
      from: { ...from },
      v: { ...v },
      g: BOMB_G,
      to: { ...to },
      missed: outcome !== 'hit',
      x: relX,
      y: relY,
      z: relZ,
      when,
    })
  return true
}
function resolveClips(world) {
  const { s } = world
  let live = 0
  for (const clip of s.clips) {
    const target =
      typeof clip.target === 'number'
        ? world.byId.get(clip.target)
        : clip.target?.startsWith('r')
          ? sections[Number(clip.target.slice(1))]
          : s.sites.find((p) => p.id === clip.target)
    if (!target || target.dead || target.gone || target.hp === 0 || target.mode === 'cargo') continue
    if (clip.reaction && s.t >= clip.reactAt) {
      clip.reaction = false
      if (clip.response === 'split' && !spend(target, 'arcs')) {
        clip.response = null
        if (clip.outcome === 'split') clip.outcome = 'miss'
      }
      if (clip.response) {
        target.reactingUntil = s.t + 1.1
        target.reaction = clip.response === 'evade' ? '机动规避' : '空中拦截'
        if (clip.response === 'evade') {
          world.fx('flare', target)
          target.dodgeUntil = s.t + 1.1
        }
      }
    }
    if (s.t < clip.when) {
      s.clips[live++] = clip
      continue
    }
    if (clip.outcome === 'hit') world.damage(target, clip.bomb ? (target.kind === 'ground' ? 120 : 180) : target.kind === 'air' && target.hp > 60 ? 52 : 66)
  }
  s.clips.length = live
}

export function cueMount(world, u, t) {
  if (
    !t ||
    !t.id ||
    !profile(u).reach ||
    u.service ||
    u.waitFor ||
    empty(u) ||
    dist(u, t.center || t) > profile(u).reach ||
    u.cool > world.s.t ||
    u.dead ||
    u.hp === 0
  )
    return
  if (u.track && u.track !== t.id && u.trackingUntil > world.s.t + 0.8) return
  if (u.burst && u.burst.target !== t.id) return
  if (!bookAction(world, u, t)) return
  u.track = t.id
  u.trackingUntil = world.s.t + 1.8
  u.task = '转向跟随'
}
function pose(world, u, dt) {
  if (!u.track) return
  const { s } = world
  const v =
    typeof u.track === 'number'
      ? world.byId.get(u.track)
      : u.track.startsWith('r')
        ? sections[Number(u.track.slice(1))]
        : s.sites.find((p) => p.id === u.track)
  const at = v?.center || v
  if (
    !v ||
    u.service ||
    u.waitFor ||
    empty(u) ||
    v.hp === 0 ||
    v.dead ||
    v.gone ||
    u.dead ||
    u.hp === 0 ||
    s.t > u.trackingUntil ||
    dist(u, at) > profile(u).reach ||
    ['cargo', 'waiting', 'loading'].includes(u.mode)
  ) {
    delete u.track
    delete u.burst
    u.trackingUntil = 0
    return
  }
  const yaw = Math.atan2(at.z - u.z, at.x - u.x)
  const tilt = Math.atan2((at.y || 0.5) - 1.38, dist(u, at))
  u.mount ??= u.h || 0
  u.tilt ??= u.role === 'flak' || u.role === 'guard' ? 0.085 : 0.47
  const delta = Math.atan2(Math.sin(yaw - u.mount), Math.cos(yaw - u.mount))
  u.mount += clamp(delta, -dt * 3, dt * 3)
  u.tilt += clamp(tilt - u.tilt, -dt * 2.2, dt * 2.2)
  if (Math.abs(delta) > 0.11 || Math.abs(tilt - u.tilt) > 0.12 || u.cool > s.t) return
  if (!bookAction(world, u, v)) return
  u.task = u.role === 'flak' ? '连续曳光' : '阵地值勤'
  if (u.role === 'flak' || (u.role === 'guard' && (v.kind === 'ground' || groundedAir(v)))) {
    if (u.burst) return
    beginBurst(world, u, v)
    u.cool = s.t + (u.role === 'flak' ? 0.15 : 2.6)
  } else {
    u.flashAt = s.t
    u.cool = s.t + (u.role === 'shield' ? 3 + world.rand() * 1.5 : 6 + world.rand() * 4)
    castArc(world, u, v, 0.31)
  }
}
export function stepBeats(world, dt) {
  if (world.s.clips.length) resolveClips(world)
  for (const u of world.s.units) if (u.track) pose(world, u, dt)
  for (const b of world.s.sites) if (b.track) pose(world, b, dt)
}

export function passTraffic(world, r, foes) {
  if (!r.leave) return
  const { s } = world
  const inbound = s.units.filter(
    (u) =>
      !u.enemy && !u.dead && u.kind === 'air' && u.order && !u.lift && ['flight', 'inbound'].includes(u.mode),
  )
  for (const u of inbound) {
    const close = foes.find((v) => v.kind === 'air' && v.role !== 'e3' && dist(u, v) < 620)
    if (!close) continue
    r.report = true
    r.source ??= u.name + ' 增援队'
    if (u.assignment === r.id && u.contact) {
      if (dist(u, close) < 145 && close.cool <= s.t && availableAction(world, close, u)) {
        castArc(world, close, u, 0.35)
        close.cool = s.t + 6
        if (!u.passSeen) {
          world.log(u.name + ' · 增援途中短暂交战', 'warn')
          u.passSeen = true
        }
      }
      continue
    }
    if (u.contact || u.avoidUntil > s.t) continue
    const dest = fields[u.base]
    const angle = Math.atan2(dest.z - u.z, dest.x - u.x) + (u.order % 2 ? 1 : -1) * 1.1
    u.avoid = point(
      clamp(u.x + Math.cos(angle) * 690, 100 - X, X - 100),
      clamp(u.z + Math.sin(angle) * 690, 100 - Z, Z - 100),
    )
    u.avoidUntil = s.t + 6
    u.task = '绕行 · 继续增援'
  }
}
