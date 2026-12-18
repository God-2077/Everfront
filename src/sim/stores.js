// Abstract resources in game points. A dispatch reservation is never a refill.
const kits = {
  f16: [106, 1, 12, 150],
  f15: [124, 1.08, 16, 165],
  f22: [118, 1.16, 14, 180],
  f35: [115, 1.04, 14, 150],
  a10: [128, 0.95, 10, 225],
  mq9: [95, 0.74, 9, 0],
  bomber: [182, 1.2, 0, 0],
  e3: [204, 1, 0, 0],
  kc46: [220, 0.91, 0, 0],
  c130: [154, 0.85, 0, 0],
  c17: [190, 1, 0, 0],
  uh60: [98, 0.81, 0, 0],
  uh1: [86, 0.76, 0, 0],
  ah64: [97, 0.85, 8, 130],
  guard: [88, 1.15, 0, 42],
  shield: [82, 1, 24, 0],
  battery: [0, 0, 40, 0],
  flak: [92, 1.08, 0, 560],
  truck: [76, 0.83, 0, 0],
  engineer: [100, 0.8, 0, 0],
  fueler: [90, 0.86, 0, 0],
  ammo: [90, 0.9, 0, 0],
  maint: [92, 0.85, 0, 0],
}
export function provision(u) {
  const [tank, burn, arcs, rounds] = kits[u.role] || kits.truck
  if (u.role === 'bomber') {
    if (!u.maxHp) u.hp *= 2
    u.maxHp = 200
    u.maxBombs = 16
    u.bombs ??= u.arcs == null ? 16 : Math.min(16, u.arcs)
    delete u.burst
  }
  u.tank = tank
  u.burn = burn
  u.fuel ??= tank
  u.maxArcs = arcs
  u.maxRounds = rounds
  u.arcs ??= arcs
  u.rounds ??= rounds
  u.capacity = u.role === 'kc46' ? 330 : u.role === 'fueler' ? 380 : u.role === 'ammo' ? 600 : 0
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
