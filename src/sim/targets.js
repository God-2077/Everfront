// Classification follows the current animation state, not just the roster category.
export const surface = (u) =>
  u.kind === 'ground' ||
  (u.kind === 'air' &&
    u.y <= 0.05 &&
    [
      'parked',
      'queued',
      'taxi',
      'roll',
      'taxiIn',
      'liftRoll',
      'loading',
      'loadTaxi',
      'liftPark',
      'unloading',
      'liftTaxi',
    ].includes(u.mode))
export const flakTarget = (v) =>
  v?.kind === 'air' &&
  !v.dead &&
  !v.gone &&
  v.y > 0 &&
  ['flight', 'home', 'inbound', 'liftCruise', 'depart'].includes(v.mode)
export function canTarget(u, v) {
  if (!v || v.dead || v.gone || v.mode === 'cargo' || v.mode === 'waiting') return false
  if (u.role === 'flak') return flakTarget(v)
  if (u.role === 'shield' || u.role === 'battery') return v.kind === 'air' && v.y > 0
  const ground = v.kind !== 'air' || surface(v)
  if (u.role === 'guard' || u.role === 'bomber') return ground
  return ground ? !!u.strike || (u.enemy && u.fast) : !!u.fast
}
// Use the observed change of sprite position. Bound the look-ahead after a sharp turn.
export function sight(u, v) {
  if (u.role !== 'flak') return v
  const lead = Math.min(0.65, Math.hypot(v.x - u.x, v.z - u.z, v.y - 1.38) / 160)
  return { x: v.x + (v.vx || 0) * lead, y: v.y + (v.vy || 0) * lead, z: v.z + (v.vz || 0) * lead }
}
