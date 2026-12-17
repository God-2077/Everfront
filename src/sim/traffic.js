import { clamp, X, Z } from './map.js'

// A broad phase sorted on x keeps distant flights out of the pair loop.
// Save these samples outside the serializable roster.
const free = (u) => ['flight', 'inbound', 'home', 'liftCruise'].includes(u.mode)
const radius = (u) => (['c130', 'c17', 'bomber', 'kc46', 'e3'].includes(u.role) ? 2.05 : u.heli ? 1.4 : 1.15)
const byX = (a, b) => a.x - b.x
export class AirTraffic {
  constructor() {
    this.samples = []
    this.cache = new WeakMap()
  }
  begin(units) {
    this.samples.length = 0
    for (const u of units) {
      if (u.dead || u.kind !== 'air' || u.mode === 'waiting' || u.y <= 0) continue
      let a = this.cache.get(u)
      if (!a) {
        a = { u, r: radius(u) }
        this.cache.set(u, a)
      }
      a.x = u.x
      a.y = u.y
      a.z = u.z
      a.lift = a.sideX = a.sideZ = 0
      this.samples.push(a)
    }
  }
  resolve(world, dt) {
    const air = this.samples.sort(byX)
    for (let i = 0; i < air.length; i++) {
      const a = air[i],
        u = a.u
      if (u.dead || u.gone) continue
      for (let j = i + 1; j < air.length; j++) {
        const b = air[j],
          v = b.u
        if (
          u.refuel === v.id ||
          v.refuel === u.id ||
          u.receiver === v.id ||
          v.receiver === u.id
        )
          continue
        const dx = b.x - a.x,
          dz = b.z - a.z,
          dy = b.y - a.y
        if (dx > 90) break
        if (Math.abs(dz) > 90 || Math.abs(dy) > 9 || v.dead || v.gone) continue
        const vx = v.x - u.x - dx,
          vz = v.z - u.z - dz,
          vy = v.y - u.y - dy
        const size = a.r + b.r
        // Closest point of two swept ellipsoids over this substep. Taller
        // separations can cross in projection without causing an accident.
        const scale = size / 0.8
        const t = clamp(
          -(dx * vx + dz * vz + dy * vy * scale * scale) /
            (vx * vx + vz * vz + vy * vy * scale * scale + 1e-12),
          0,
          1,
        )
        if ((dx + t * vx) ** 2 + (dz + t * vz) ** 2 + ((dy + t * vy) * scale) ** 2 < size * size) {
          for (const p of [a, b]) {
            const craft = p.u
            craft.x = p.x + (craft.x - p.x) * t
            craft.y = p.y + (craft.y - p.y) * t
            craft.z = p.z + (craft.z - p.z) * t
            craft.collision = true
            world.loss(craft)
          }
          world.s.collisions = (world.s.collisions || 0) + 1
          world.log(u.name + ' 与 ' + v.name + ' 空中相撞', 'warn', true)
          break
        }
        // Start separating before hulls touch. Locked takeoff and landing
        // paths are left to their runway scheduler.
        const future = clamp(-(dx * vx + dz * vz) / (vx * vx + vz * vz + 1e-12), 0, 0.6 / dt)
        const fx = dx + vx * future,
          fz = dz + vz * future
        const d2 = fx * fx + fz * fz
        if (d2 > 121 || Math.abs(dy) > 5) continue
        const vertical = Math.abs(dy) > 0.05 ? Math.sign(dy) : u.id > v.id ? -1 : 1
        const rise = vertical * clamp((4 - Math.abs(dy)) * 2, 0, 7)
        const k = clamp(10 - Math.sqrt(d2), 0, 6) / Math.max(1, Math.sqrt(d2))
        a.lift -= rise
        b.lift += rise
        a.sideX -= fx * k
        a.sideZ -= fz * k
        b.sideX += fx * k
        b.sideZ += fz * k
      }
    }
    for (const a of air) {
      const u = a.u
      if (u.dead || u.gone || !free(u) || (!a.lift && !a.sideX && !a.sideZ)) continue
      u.y = clamp(u.y + dt * clamp(a.lift, -7, 7), Math.min(u.y, 5), Math.max(48, u.y))
      u.x = clamp(u.x + dt * clamp(a.sideX, -6, 6), -X, X)
      u.z = clamp(u.z + dt * clamp(a.sideZ, -6, 6), -Z, Z)
    }
  }
}
