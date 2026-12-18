import { fields, roads, dist, onRoad, point } from './map.js'

// Precompute straight stretches on the links adjoining each base. Keep the
// entire landing and departure roll inside one damage section and away
// from junctions, the depot perimeter and the repair crew at the crater.
const sites = fields.map((_, base) => {
  const list = []
  for (const r of roads) {
    if (r.a !== base && r.b !== base) continue
    const dir = r.a === base ? 1 : -1
    const seg = dir > 0 ? r.sections[0] : r.sections.at(-1)
    for (let j = 0; j < r.lengths.length; j++) {
      const start = Math.max(seg.start, r.lengths[j - 1] || 0)
      const end = Math.min(seg.end, r.lengths[j])
      for (const [a, b] of [
        [start, Math.min(end, seg.mid - 18)],
        [Math.max(start, seg.mid + 18), end],
      ]) {
        if (b - a < 224) continue
        const s = dir > 0 ? Math.max(335, a + 112) : Math.min(r.length - 335, b - 112)
        if (s - a < 112 || b - s < 112) continue
        const p = onRoad(r, s),
          q = onRoad(r, s + dir)
        list.push({
          ...p,
          dx: q.x - p.x,
          dz: q.z - p.z,
          dir,
          s,
          road: r.i,
          section: seg.i,
          distance: dir > 0 ? s : r.length - s,
        })
      }
    }
  }
  return list.sort((a, b) => a.distance - b.distance)
})

export const roadPoint = (p, n) => point(p.x + n * p.dx, p.z + n * p.dz)
export function inLandingZone(p, x, z) {
  x -= p.x
  z -= p.z
  const forward = x * p.dx + z * p.dz
  return forward > -81 && forward < 96 && Math.abs(x * p.dz - z * p.dx) < 6
}

export function clearLandingZone(s, p, owner) {
  for (const v of s.units) {
    if (v === owner || v.dead || v.gone || v.mode === 'cargo' || v.mode === 'waiting') continue
    if (v.lift?.diversion && dist(v.lift.diversion, p) < 200) return false
    if (v.y < 2 && inLandingZone(p, v.x, v.z)) return false
  }
  return true
}

export function landingSite(s, base, checkTraffic = false) {
  for (const hp of [2, 1])
    for (const p of sites[base])
      if (s.health[p.section] === hp && (!checkTraffic || clearLandingZone(s, p))) return p
}
