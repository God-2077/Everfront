import { clamp, dist, X, Z } from './map.js'
import { fly, turn, circle, angle } from './motion.js'

// Contact points in unscaled model space (+X nose, +Y up).
export const boom = { x: -2.32, y: 0.24, len: 1.45, down: 0.5 }
const receptacles = {
  c130: { x: 0.67, y: 0.61 },
  c17: { x: 0.85, y: 0.88 },
  e3: { x: 0.85, y: 0.69 },
  mq9: { x: 0.12, y: 0.32 },
}
const standard = { x: 0.2, y: 0.41 }
export const socket = (role) => receptacles[role] || standard
export const aircraftScale = (role) =>
  ['kc46', 'c130', 'c17', 'e3'].includes(role) ? 1.05 : role === 'mq9' ? 1.15 : 1.25
export function contactPoint(t, u) {
  const s = aircraftScale(t.role),
    k = aircraftScale(u.role),
    port = socket(u.role)
  const d = (boom.x - boom.len * Math.cos(boom.down)) * s - port.x * k
  return {
    x: t.x + d * Math.cos(t.h),
    z: t.z + d * Math.sin(t.h),
    y: t.y + (boom.y - boom.len * Math.sin(boom.down)) * s - port.y * k,
  }
}
export function unpair(w, u) {
  const peer = w.byId.get(u.receiver || u.refuel)
  for (const v of [u, peer])
    if (v) {
      for (const key of [
        'airService',
        'joinFuel',
        'receiver',
        'refuel',
        'docked',
        'joinBy',
        'straight',
        'steady',
        'retracting',
      ])
        delete v[key]
    }
}
// Both participants use the tanker's end-of-step pose irrespective of roster order.
export function rendezvousFuel(w, u, dt) {
  const peer = w.byId.get(u.refuel || u.receiver)
  if (
    !peer ||
    peer.dead ||
    peer.back ||
    u.back ||
    w.s.recall ||
    w.s.t > (u.joinBy || peer.joinBy) ||
    u.fuel < u.tank * 0.16 ||
    peer.fuel < peer.tank * 0.16
  ) {
    unpair(w, u)
    return false
  }
  const t = u.receiver ? u : peer,
    r = u.receiver ? peer : u
  if (t.mode !== 'flight') {
    r.task = '等待加油机起飞'
    fly(r, circle(t, w.s.t * 0.13, 150), 14, 20, dt)
    return true
  }
  if (!t.straight && dist(t, r) < 150 && Math.abs(t.x) < X - 500 && Math.abs(t.z) < Z - 500) t.straight = true
  if (u === t) {
    t.task = '空中加油 · 会合'
    if (t.straight && (Math.abs(t.x) > X - 120 || Math.abs(t.z) > Z - 120)) delete t.straight
    fly(t, t.straight ? circle(t, t.h, 80) : r, 18, t.straight ? 16 : 22, dt)
    t.movedAt = w.s.t
    return true
  }
  r.task = '等待空中加油'
  const p = contactPoint(t, r)
  const d = dist(r, p)
  if (!t.straight || d > 65) {
    fly(r, p, p.y - 2.5, Math.min(54, 22 + d * 0.19), dt)
    return true
  }
  // Join from below. Bleed off relative speed before closing the last gap.
  const advance = t.movedAt === w.s.t ? 0 : t.v * dt
  p.x += Math.cos(t.h) * advance
  p.z += Math.sin(t.h) * advance
  const dx = p.x - r.x - Math.cos(t.h) * t.v * dt,
    dz = p.z - r.z - Math.sin(t.h) * t.v * dt
  const gap = Math.hypot(dx, dz)
  const k = Math.min(1, dt * 2.8, (dt * 14) / Math.max(0.001, gap))
  turn(r, t.h, 1.2, dt)
  r.x += Math.cos(t.h) * t.v * dt + dx * k
  r.z += Math.sin(t.h) * t.v * dt + dz * k
  r.v = t.v
  const dy = p.y - r.y - clamp((gap - 1) * 0.7, 0, 2.5)
  r.y += clamp(dy * Math.min(1, dt * 3), -2 * dt, 2 * dt)
  return true
}
export function stowBoom(w, t, dt) {
  if (!t.retracting) return false
  if (t.mode !== 'flight' || t.back || t.manual || w.s.recall) {
    delete t.retracting
    return false
  }
  t.task = '空中加油 · 收管'
  fly(t, circle(t, t.h, 80), 18, 16, dt)
  t.movedAt = w.s.t
  return true
}
export function couple(w, dt) {
  for (const t of w.s.units) {
    if (t.role !== 'kc46') continue
    const u = w.byId.get(t.receiver)
    const near = u && t.straight && t.mode === 'flight' && u.mode === 'flight' && dist(t, u) < 15
    const target = !t.retracting && near ? 1 : 0
    t.boom = clamp((t.boom || 0) + (target ? dt : -dt) * 0.38, 0, 1)
    if (t.retracting && t.boom === 0) {
      t.back = true
      delete t.retracting
      continue
    }
    if (!u) continue
    const p = contactPoint(t, u)
    const aligned =
      near &&
      t.boom === 1 &&
      dist(u, p) < 0.008 &&
      Math.abs(u.y - p.y) < 0.008 &&
      Math.abs(angle(t.h - u.h)) < 0.002 &&
      [t, u].every((a) => Math.abs(a.pitch || 0) + Math.abs(a.bank || 0) < 0.001)
    t.steady = aligned ? (t.steady || 0) + dt : 0
    t.docked = u.docked = t.steady >= 0.25
    if (!t.docked) {
      delete u.airService
      delete t.airService
      continue
    }
    const n = Math.min(dt * 6, u.tank - u.fuel, t.stock)
    u.task = t.task = '空中加油中'
    u.joinFuel ??= u.fuel
    u.fuel += n
    t.stock -= n
    u.airService = t.airService = {
      text: u.task,
      pct: Math.round((100 * (u.fuel - u.joinFuel)) / Math.max(0.01, u.tank - u.joinFuel)),
      eta: Math.ceil(Math.min(t.stock, u.tank - u.fuel) / 6),
    }
    if (t.stock < 0.01 || u.fuel >= u.tank - 0.01) {
      unpair(w, u)
      t.retracting = true
    }
  }
}
