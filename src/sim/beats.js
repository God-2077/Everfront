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
    if (u.salvo && u.bombs > 0) addAction(w, u.salvo.target, u.id, u.role)
    else if (u.burst) addAction(w, u.burst.target, u.id, u.role)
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
  if (u.role === 'flak' && (!t || t.kind !== 'air' || t.mode !== 'flight' || t.dead || t.gone)) return false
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
const BOMB_TARGET_Y = 0.25
const BOMB_BELLY_Y = 0.169
const BOMB_LATERAL = 2.4
const SALVO_BATCH = 4
const SALVO_INTERVAL = 0.3
function resolveBombTarget(world, id) {
  if (typeof id === 'number') return world.byId.get(id) || world.s.units.find((u) => u.id === id)
  if (typeof id !== 'string') return null
  return id.startsWith('r') ? sections[Number(id.slice(1))] : world.s.sites.find((p) => p.id === id)
}
function validBombTarget(world, t) {
  if (!t || t.kind === 'air' || t.dead || t.gone || t.hp === 0 || t.mode === 'cargo') return false
  if (t.i !== undefined) return world.s.health[t.i] > 0
  return true
}
function bombRadius(t) {
  if (t.kind === 'ground' || typeof t.id === 'number') return 5
  if (t.i !== undefined) return 10
  if (Number.isFinite(t.w) && Number.isFinite(t.d)) return clamp(Math.max(t.w, t.d) / 2, 3, 14)
  return 9
}
function bombPlaneVelocity(u) {
  const speed = u.v || 0,
    pitch = u.pitch || 0
  return {
    x: Math.cos(u.h) * Math.cos(pitch) * speed,
    y: Math.sin(pitch) * speed,
    z: Math.sin(u.h) * Math.cos(pitch) * speed,
  }
}
function bombFallTime(fromY, vy) {
  const disc = vy * vy + 2 * BOMB_G * Math.max(0, fromY - BOMB_TARGET_Y)
  return (vy + Math.sqrt(disc)) / BOMB_G
}
function bombTargetPosition(t, ahead) {
  const c = t.center || t
  let x = c.x,
    z = c.z
  if (t.kind === 'ground' && t.v > 0 && Number.isFinite(t.h)) {
    x += Math.cos(t.h) * t.v * ahead
    z += Math.sin(t.h) * t.v * ahead
  }
  return { x, z }
}
function predictBomb(u, target, delay) {
  const v = bombPlaneVelocity(u)
  const fromX = u.x + v.x * delay,
    fromY = u.y + v.y * delay + BOMB_BELLY_Y,
    fromZ = u.z + v.z * delay
  const fall = bombFallTime(fromY, v.y)
  const landX = fromX + v.x * fall,
    landZ = fromZ + v.z * fall
  const tp = bombTargetPosition(target, delay + fall)
  const dx = landX - tp.x,
    dz = landZ - tp.z
  const tx = tp.x - fromX,
    tz = tp.z - fromZ
  return {
    fromX,
    fromY,
    fromZ,
    fall,
    landX,
    landZ,
    along: dx * Math.cos(u.h) + dz * Math.sin(u.h),
    lateral: -dx * Math.sin(u.h) + dz * Math.cos(u.h),
    front: tx * Math.cos(u.h) + tz * Math.sin(u.h),
  }
}
function releaseBomb(world, u, salvo, target, delay) {
  const { s } = world
  if (u.bombs < 1 || !bookAction(world, u, target)) return false
  if (!spend(u, 'bombs')) return false
  const v = bombPlaneVelocity(u)
  const from = {
    x: u.x + v.x * delay,
    y: u.y + v.y * delay + BOMB_BELLY_Y,
    z: u.z + v.z * delay,
  }
  const fall = bombFallTime(from.y, v.y)
  const lat = (world.rand() * 2 - 1) * BOMB_LATERAL
  const bx = v.x - Math.sin(u.h) * lat,
    bz = v.z + Math.cos(u.h) * lat
  const to = { x: from.x + bx * fall, y: BOMB_TARGET_Y, z: from.z + bz * fall }
  const tp = bombTargetPosition(target, delay + fall)
  const hit = Math.hypot(to.x - tp.x, to.z - tp.z) <= bombRadius(target)
  const when = s.t + delay + fall
  const clip = {
    source: u.id,
    target: target.id,
    when,
    bomb: true,
    outcome: hit ? 'hit' : 'miss',
    air: true,
    beat: '俯冲轰炸',
    h: u.h,
    pitch: u.pitch || 0,
    batch: salvo.id,
    delay,
    duration: fall,
    from,
    v: { x: bx, y: v.y, z: bz },
    g: BOMB_G,
    to,
  }
  s.clips.push(clip)
  const fx = world.fx('bomb', u, target.center || target)
  if (fx)
    Object.assign(fx, {
      ...clip,
      type: 'bomb',
      missed: !hit,
      from: { ...from },
      v: { ...clip.v },
      to: { ...to },
      x: from.x,
      y: from.y,
      z: from.z,
    })
  return true
}
export function castBomb(world, u, t, power) {
  const { s } = world
  if (!t || !t.id || u.role !== 'bomber' || u.kind !== 'air' || t.kind === 'air') return false
  if (u.dead || u.gone || u.mode !== 'flight' || u.salvo || u.bombs < 1) return false
  if (!validBombTarget(world, t) || dist(u, t.center || t) > profile(u).reach) return false
  if (!availableAction(world, u, t)) return false
  if (!bookAction(world, u, t)) return false
  u.salvo = {
    id: u.id + '-' + Math.round(s.t * 100),
    target: t.id,
    left: Math.min(SALVO_BATCH, Math.floor(u.bombs)),
    interval: SALVO_INTERVAL,
    next: s.t,
    released: 0,
    expire: s.t + 16,
  }
  return true
}
function stepSalvo(world, u, dt) {
  const salvo = u.salvo
  if (!salvo) return
  const { s } = world
  const target = resolveBombTarget(world, salvo.target)
  if (
    u.dead ||
    u.gone ||
    u.mode !== 'flight' ||
    !validBombTarget(world, target) ||
    s.t > salvo.expire ||
    salvo.left <= 0
  ) {
    delete u.salvo
    return
  }
  if (salvo.released) {
    while (salvo.left > 0 && salvo.next <= s.t + dt + 1e-9) {
      const at = Math.max(salvo.next, s.t),
        delay = at - s.t
      if (!releaseBomb(world, u, salvo, target, delay)) {
        delete u.salvo
        return
      }
      salvo.released++
      salvo.left--
      salvo.next = at + salvo.interval
      salvo.expire = at + 8
    }
    if (salvo.left <= 0) delete u.salvo
    return
  }
  const radius = bombRadius(target)
  const corridor = Math.max(radius * 2, 26)
  const closeLimit = Math.max(radius * 3, 70)
  const targetPos = target.center || target
  const nearTarget = dist(u, targetPos) <= closeLimit
  if (!salvo.closeAt && nearTarget) salvo.closeAt = s.t
  const p0 = predictBomb(u, target, 0)
  let delay = null
  if (p0.along <= 0) {
    const p1 = predictBomb(u, target, dt)
    if (p1.along >= 0 && Math.abs(p0.lateral) <= corridor) {
      let lo = 0,
        hi = dt
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2
        if (predictBomb(u, target, mid).along < 0) lo = mid
        else hi = mid
      }
      const f = (lo + hi) / 2
      if (Math.abs(predictBomb(u, target, f).lateral) <= corridor) delay = f
    }
  } else if (Math.abs(p0.along) <= radius * 0.85 && Math.abs(p0.lateral) <= radius * 0.85) delay = 0
  if (
    delay == null &&
    nearTarget &&
    Math.abs(p0.lateral) > radius &&
    ((Math.abs(p0.front) <= Math.max(radius, 18) &&
      s.t - salvo.closeAt >= 1.5) ||
      s.t - salvo.closeAt >= 3)
  )
    delay = 0
  if (delay == null) return
  if (!releaseBomb(world, u, salvo, target, delay)) {
    delete u.salvo
    return
  }
  salvo.released = 1
  salvo.left--
  salvo.next = s.t + delay + salvo.interval
  salvo.expire = s.t + delay + 8
  if (salvo.left <= 0) delete u.salvo
}
function resolveClips(world) {
  const { s } = world
  let live = 0
  for (const clip of s.clips) {
    const target = resolveBombTarget(world, clip.target)
    if (clip.bomb) {
      if (s.t < clip.when) {
        s.clips[live++] = clip
        continue
      }
      if (target && validBombTarget(world, target) && target.kind !== 'air') {
        const at = target.center || target,
          dx = clip.to.x - at.x,
          dz = clip.to.z - at.z,
          radius = bombRadius(target)
        if (dx * dx + dz * dz <= radius * radius)
          world.damage(target, target.kind === 'ground' ? 120 : 180)
      }
      continue
    }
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
    if (clip.outcome === 'hit')
      world.damage(target, target.kind === 'air' && target.hp > 60 ? 52 : 66)
  }
  s.clips.length = live
}

export function cueMount(world, u, t) {
  if (u.role === 'flak' && (!t || t.kind !== 'air' || t.mode !== 'flight' || t.dead || t.gone)) return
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
    (u.role === 'flak' && (v.kind !== 'air' || v.mode !== 'flight')) ||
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
  for (const u of world.s.units) if (u.salvo) stepSalvo(world, u, dt)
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
