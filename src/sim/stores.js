import { assets } from './map.js'

// Abstract resources in game points. A dispatch reservation is never a refill.
export function provision(u) {
  const spec = assets[u.role]
  const { tank, burn, maxArcs: arcs, maxRounds: rounds } = spec
  if (spec.maxBombs) {
    if (!u.maxHp) u.hp *= spec.hp / 100
    u.maxHp = spec.hp
    u.maxBombs = spec.maxBombs
    u.bombs ??= u.arcs == null ? spec.maxBombs : Math.min(spec.maxBombs, u.arcs)
    delete u.burst
  }
  u.tank = tank
  u.burn = burn
  u.fuel ??= tank
  u.maxArcs = arcs
  u.maxRounds = rounds
  u.arcs ??= arcs
  u.rounds ??= rounds
  u.capacity = spec.capacity
  u.stock ??= u.capacity
  for (const [key, max] of [
    ['fuel', tank],
    ['arcs', arcs],
    ['rounds', rounds],
    ['stock', u.capacity],
  ])
    u[key] = Math.max(0, Math.min(max, u[key]))
}
export const armed = (u) => u.maxArcs || u.maxRounds || u.maxBombs
export const empty = (u) => armed(u) && u.arcs < 1 && u.rounds < 1 && !(u.bombs > 0)
export const lowAmmo = (u) =>
  (u.maxArcs && u.arcs < 0.28 * u.maxArcs) || (u.maxRounds && u.rounds < 0.25 * u.maxRounds)
export const needFuel = (u) => u.fuel < u.tank * 0.6 || (u.role === 'kc46' && u.stock < u.capacity * 0.45)
export const outOfService = (u) =>
  u.service || u.waitFor || u.needHome || u.receiver || u.refuel || u.fuel <= 0 || empty(u) || u.hp < 32
export const depotKind = { ammo: 'store', fueler: 'fuel', maint: 'shop' }
// A booking is not physical servicing. Guns and launchers are safe to operate until crews connect.
export function weaponBlocked(u) {
  if (!u.service && !u.waitFor) return false
  const type = u.service?.type ?? u.waitFor
  const mobile = u.role === 'flak' || u.role === 'shield'
  if (mobile && type === 'shop') {
    // Keep the turret live outside the workshop. Entry, work and exit
    // all take place inside the protected bay.
    return !!u.service && !['approach', 'home'].includes(u.service.stage)
  }
  if ((mobile || u.role === 'battery') && type === 'ammo')
    return !!u.service && u.service.stage !== 'travel'
  return true
}
export function spend(u, key) {
  if (u[key] === undefined) provision(u)
  if (u[key] < 1 || u.dead || weaponBlocked(u)) return false
  u[key]--
  return true
}
export function consume(u, x, z, dt) {
  if (u.mode === 'cargo' || u.mode === 'parked' || u.mode === 'waiting' || u.dead) return
  const dx = u.x - x,
    dz = u.z - z
  const moving = dx * dx + dz * dz
  if (moving < 0.000001 && !(u.y > 1)) return
  const flight = u.kind === 'air'
  const d = Math.sqrt(moving)
  u.fuel = Math.max(0, u.fuel - u.burn * (flight ? dt * 0.032 + d * 0.00074 : d * 0.00086 + dt * 0.00075))
}
