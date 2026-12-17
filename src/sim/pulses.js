import { clamp, dist } from './map.js'
import { fly, height } from './motion.js'

// Arcade animation. A short strip of bright pixels travels along the local
// +X axis of the aircraft mesh. It has no homing or physical ballistics.
const visible = (u) => u && !u.dead && !u.gone && u.mode !== 'cargo' && u.mode !== 'waiting'
const altitude = (u) => u.y || 0.5
import { canTarget, sight, surface, flakTarget } from './targets.js'
import { spend } from './stores.js'
export function beginBurst(world, u, target) {
  if (u.role === 'bomber' || !canTarget(u, target)) return
  u.burst = {
    target: target.id,
    end: world.s.t + 2.3,
    next: 0,
    left: u.role === 'guard' ? 1 : u.role === 'flak' ? 28 : 15,
    aligned: 0,
  }
}
export function animatePass(world, u, dt) {
  const clip = u.burst
  if (!clip) return false
  const v = world.byId.get(clip.target)
  if (
    !visible(v) ||
    !canTarget(u, v) ||
    world.s.t >= clip.end ||
    dist(u, v) > 72 ||
    u.back ||
    (!u.enemy && !u.contact && !u.manual)
  ) {
    delete u.burst
    return false
  }
  u.task = clip.aligned >= 0.1 ? '机炮连发' : '转向咬住目标'
  fly(u, v, height(u), Math.max(16, v.v || 0), dt)
  return true
}

function tickActor(world, u, dt) {
  const clip = u.burst
  const v = world.byId.get(clip.target)
  const ground = u.kind === 'ground'
  if (
    !visible(v) ||
    !canTarget(u, v) ||
    !visible(u) ||
    world.s.t >= clip.end ||
    (ground
      ? u.track !== v.id
      : u.mode !== 'flight' ||
        u.back ||
        (u.enemy ? world.raidIndex.get(u.wing)?.leave : !u.contact && !u.manual))
  ) {
    delete u.burst
    return
  }
  const baseY = ground ? 1.38 : u.y
  const at = sight(u, v)
  const dx = at.x - u.x,
    dy = altitude(at) - baseY,
    dz = at.z - u.z
  if (!ground) {
    const pose = Math.atan2(dy, Math.hypot(dx, dz))
    u.pitch = (u.pitch || 0) + clamp(pose - (u.pitch || 0), -dt * 1.9, dt * 1.9)
  }
  const pitch = ground ? u.tilt : u.pitch,
    h = ground ? u.mount : u.h
  const x = Math.cos(h) * Math.cos(pitch),
    y = Math.sin(pitch),
    z = Math.sin(h) * Math.cos(pitch)
  const facing = dx * x + dy * y + dz * z
  const aligned = facing > 1 && facing / Math.hypot(dx, dy, dz) > 0.988
  clip.aligned = aligned ? clip.aligned + dt : 0
  const reach = ground ? 110 : 60
  if (clip.aligned < 0.1 || facing > reach) {
    clip.next = 0
    return
  }
  // Keep the spacing between successive streaks even at the largest tick.
  const now = world.s.t
  if (!clip.next) clip.next = now
  while (clip.next <= now && clip.left) {
    if (!spend(u, 'rounds')) {
      delete u.burst
      return
    }
    const tip = ground ? (u.role === 'flak' ? 2.44 : 2.9) : 1
    const side = u.role === 'flak' ? (clip.left % 2 ? -0.58 : 0.58) : 0
    const flak = u.role === 'flak'
    const spread = flak ? 0.075 : 0
    const err = () => (spread ? (world.rand() - 0.5) * spread : 0)
    const sx = x + err(),
      sy = y + err(),
      sz = z + err(),
      len = Math.hypot(sx, sy, sz)
    const p = {
      flak,
      surface: surface(v),
      x: u.x + x * tip - side * Math.sin(h),
      y: baseY + y * tip,
      z: u.z + z * tip + side * Math.cos(h),
      dx: sx / len,
      dy: sy / len,
      dz: sz / len,
      lastX: v.x,
      lastY: altitude(v),
      lastZ: v.z,
      target: v.id,
      source: u.id,
      life: reach / 160,
      span: reach / 160,
      index: clip.left,
      score: u.role === 'guard' ? 38 : ground ? 1.6 : 6,
    }
    world.fx('blink', p)
    u.flashAt = now
    if (now === clip.next || advancePulse(world, p, now - clip.next)) world.s.pulses.push(p)
    clip.next += ground ? 0.036 : 0.029
    clip.left--
  }
  if (!clip.left) delete u.burst
}

// Test the swept animation segment against the moving game hitbox. Misses
// expire silently. The camera and display frame rate don't affect the result.
function advancePulse(world, p, dt) {
  const v = world.byId.get(p.target)
  if (
    p.life <= 0 ||
    !visible(v) ||
    (p.flak && !flakTarget(v)) ||
    (v.kind === 'air' && p.surface != null && surface(v) !== p.surface)
  ) {
    p.target = null
    return coast(p, dt)
  }
  // Both sprites must be sampled over the same fraction of the last tick.
  const span = Math.min(dt, p.life)
  const fraction = span / dt
  const step = 160 * span
  const x = p.x - p.lastX,
    y = p.y - p.lastY,
    z = p.z - p.lastZ
  const mx = step * p.dx - (v.x - p.lastX) * fraction,
    my = step * p.dy - (altitude(v) - p.lastY) * fraction,
    mz = step * p.dz - (v.z - p.lastZ) * fraction
  const t = clamp(-(x * mx + y * my + z * mz) / (mx * mx + my * my + mz * mz + 1e-12), 0, 1)
  const radius = v.kind === 'air' ? 1.65 : 1.45
  if ((x + t * mx) ** 2 + (y + t * my) ** 2 + (z + t * mz) ** 2 <= radius * radius) {
    world.damage(v, p.score ?? 9)
    return false
  }
  p.lastX = v.x
  p.lastY = altitude(v)
  p.lastZ = v.z
  return coast(p, dt)
}
function coast(p, dt) {
  p.x += 160 * dt * p.dx
  p.y += 160 * dt * p.dy
  p.z += 160 * dt * p.dz
  p.life -= dt
  p.fade = clamp(1 + Math.min(0, p.life) / 0.23, 0, 1)
  return p.fade > 0 && p.y >= 0
}
export function updatePulses(world, dt) {
  const pulses = world.s.pulses
  let live = 0
  const tails = (world.s.afterglow ??= [])
  let count = 0
  for (const p of tails) if (coast(p, dt)) tails[count++] = p
  tails.length = count
  for (const p of pulses)
    if (advancePulse(world, p, dt)) {
      if (p.life > 0) pulses[live++] = p
      else tails.push(p)
    }
  pulses.length = live
  for (const u of world.s.units) if (u.burst) tickActor(world, u, dt)
}
