import { clamp, dist } from './map.js'
import { fly, height } from './motion.js'

// Arcade animation. A short strip of bright pixels travels along the local
// +X axis of the aircraft mesh. It has no homing or physical ballistics.
const visible = (u) => u && !u.dead && !u.gone && u.mode !== 'cargo' && u.mode !== 'waiting'
const altitude = (u) => u.y || 0.5
import { spend } from './stores.js'
export function beginBurst(world, u, target) {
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
    !visible(u) ||
    world.s.t >= clip.end ||
    (u.role === 'flak' && (v.kind !== 'air' || v.mode !== 'flight' || v.dead || v.gone)) ||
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
  const tx = v.x - u.x,
    ty = altitude(v) - baseY,
    tz = v.z - u.z
  if (!ground) {
    const pose = Math.atan2(ty, Math.hypot(tx, tz))
    u.pitch = (u.pitch || 0) + clamp(pose - (u.pitch || 0), -dt * 1.9, dt * 1.9)
  }
  const pitch = ground ? u.tilt : u.pitch,
    h = ground ? u.mount : u.h
  const px = Math.cos(h) * Math.cos(pitch),
    py = Math.sin(pitch),
    pz = Math.sin(h) * Math.cos(pitch)
  const facing = tx * px + ty * py + tz * pz
  const aligned = facing > 1 && facing / Math.hypot(tx, ty, tz) > 0.988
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
    let ax = px,
      ay = py,
      az = pz
    if (ground) {
      const speed = v.v || 0,
        cp = Math.cos(v.pitch || 0)
      const vx = Math.cos(v.h || 0) * cp * speed,
        vy = Math.sin(v.pitch || 0) * speed,
        vz = Math.sin(v.h || 0) * cp * speed
      const s2 = 25600 - (vx * vx + vy * vy + vz * vz),
        dot = tx * vx + ty * vy + tz * vz
      let flight = s2 > 1e-6 ? (dot + Math.sqrt(Math.max(0, dot * dot + s2 * (tx * tx + ty * ty + tz * tz)))) / s2 : Math.hypot(tx, ty, tz) / 160
      flight = clamp(flight, 0, reach / 160)
      const lx = tx + vx * flight,
        ly = ty + vy * flight,
        lz = tz + vz * flight
      const range = Math.hypot(lx, ly, lz) || 1,
        err =
          v.kind === 'air'
            ? 0.05 + 0.0002 * Math.min(reach, range)
            : 0.014 + 0.0001 * Math.min(reach, range)
      const hf = Math.atan2(lz, lx) + (world.rand() * 2 - 1) * err,
        pf = Math.atan2(ly, Math.hypot(lx, lz)) + (world.rand() * 2 - 1) * err * 0.7
      ax = Math.cos(hf) * Math.cos(pf)
      ay = Math.sin(pf)
      az = Math.sin(hf) * Math.cos(pf)
    }
    const p = {
      x: u.x + px * tip - side * Math.sin(h),
      y: baseY + py * tip,
      z: u.z + pz * tip + side * Math.cos(h),
      dx: ax,
      dy: ay,
      dz: az,
      lastX: v.x,
      lastY: altitude(v),
      lastZ: v.z,
      target: v.id,
      source: u.id,
      life: (reach * 1.4) / 160,
      span: (reach * 1.4) / 160,
      reach,
      fadeSpan: (reach * 0.4) / 160,
      fade: 1,
      index: clip.left,
      score: u.role === 'guard' ? 38 : ground ? 3 : 6,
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
  const tracked = visible(v)
  const source = world.byId.get(p.source)
  const canHit =
    tracked && !(source?.role === 'flak' && (v.kind !== 'air' || v.mode !== 'flight'))
  const span = Math.min(dt, p.life)
  const step = 160 * span
  if (canHit) {
    // Both sprites must be sampled over the same fraction of the last tick.
    const fraction = span / dt
    const x = p.x - p.lastX,
      y = p.y - p.lastY,
      z = p.z - p.lastZ
    const mx = step * p.dx - (v.x - p.lastX) * fraction,
      my = step * p.dy - (altitude(v) - p.lastY) * fraction,
      mz = step * p.dz - (v.z - p.lastZ) * fraction
    const t = clamp(-(x * mx + y * my + z * mz) / (mx * mx + my * my + mz * mz + 1e-12), 0, 1)
    const radius = v.kind === 'air' ? 1.65 : 1.45
    if ((x + t * mx) ** 2 + (y + t * my) ** 2 + (z + t * mz) ** 2 <= radius * radius) {
      world.damage(v, (p.score ?? 9) * (p.fade ?? 1))
      return false
    }
  }
  p.x += step * p.dx
  p.y += step * p.dy
  p.z += step * p.dz
  if (tracked) {
    p.lastX = v.x
    p.lastY = altitude(v)
    p.lastZ = v.z
  }
  p.life -= dt
  if (p.fadeSpan) p.fade = p.life >= p.fadeSpan ? 1 : Math.max(0, p.life / p.fadeSpan)
  return p.life > 0 && p.y >= 0 && (p.fade === undefined || p.fade > 0)
}
export function updatePulses(world, dt) {
  const pulses = world.s.pulses
  let live = 0
  for (const p of pulses) if (advancePulse(world, p, dt)) pulses[live++] = p
  pulses.length = live
  for (const u of world.s.units) if (u.burst) tickActor(world, u, dt)
}
