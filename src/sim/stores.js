// Abstract resources in game points. A dispatch reservation is never a refill.
const kits = {
  f16: [106, 1, 12, 150],
  f15: [124, 1.08, 16, 165],
  f22: [118, 1.16, 14, 180],
  f35: [115, 1.04, 14, 150],
  a10: [128, 0.95, 10, 225],
  mq9: [95, 0.74, 9, 0],
  bomber: [240, 1.15, 0, 0],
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
const bombKits = { bomber: 12 }
export function provision(u) {
  const [tank, burn, arcs, rounds] = kits[u.role] || kits.truck
  u.tank = tank
  u.burn = burn
  u.fuel ??= tank
  const bombs = bombKits[u.role] || 0
  const legacy = bombs && u.maxBombs === undefined && (u.maxArcs || u.arcs !== undefined) ? Math.max(0, Math.min(bombs, u.arcs ?? bombs)) : undefined
  u.maxArcs = bombs ? 0 : arcs
  u.arcs = bombs ? 0 : (u.arcs ?? arcs)
  u.maxRounds = rounds
  u.rounds ??= rounds
  u.maxBombs = bombs
  u.bombs = Math.max(0, Math.min(bombs, u.bombs ?? legacy ?? bombs))
  u.capacity = u.role === 'kc46' ? 330 : u.role === 'fueler' ? 380 : u.role === 'ammo' ? 600 : 0
  u.stock ??= u.capacity
  const guardHp = u.role === 'bomber' ? 280 : 100
  if (u.maxHp === undefined) {
    const old = u.hp ?? guardHp
    u.maxHp = guardHp
    u.hp = (old * guardHp) / 100
  }
  u.maxHp = guardHp
  u.hp = Math.max(0, Math.min(u.maxHp, u.hp))
  for (const [key, max] of [
    ['fuel', tank],
    ['arcs', u.maxArcs],
    ['rounds', rounds],
    ['bombs', bombs],
    ['stock', u.capacity],
  ])
    u[key] = Math.max(0, Math.min(max, u[key]))
}
export const armed = (u) => u.maxArcs || u.maxRounds || u.maxBombs
export const empty = (u) => armed(u) && u.arcs < 1 && u.rounds < 1 && (u.bombs || 0) < 1
export const lowAmmo = (u) =>
  (u.maxArcs && u.arcs < 0.28 * u.maxArcs) ||
  (u.maxRounds && u.rounds < 0.25 * u.maxRounds) ||
  (u.maxBombs && (u.bombs || 0) < 0.28 * u.maxBombs)
export const needFuel = (u) => u.fuel < u.tank * 0.6 || (u.role === 'kc46' && u.stock < u.capacity * 0.45)
export const outOfService = (u) =>
  u.service || u.waitFor || u.needHome || u.receiver || u.refuel || u.fuel <= 0 || empty(u) || u.hp < (u.maxHp ?? 100) * 0.32
export const depotKind = { ammo: 'store', fueler: 'fuel', maint: 'shop' }
export function spend(u, key) {
  if (u[key] === undefined) provision(u)
  if (u[key] < 1 || u.dead || u.service || u.waitFor) return false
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
