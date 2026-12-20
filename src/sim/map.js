import { content } from '../content/active.js'

export const { fields, layout, nodes, zones, itineraries, terrain, types: assets, X, Z, deployment } = content
export const mapId = content.id
export const mapRevision = content.revision
export const eastTaxi = Math.max(...layout[0].strips.map((r) => r.connector))
export const outerLane = 4.8
export const groundPace = { road: 12, cross: 7, visitor: 11 }
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
export const dist = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2)
export const point = (x, z, y = 0) => ({ x, z, y })
export const roads = content.links.map(({ a, b, pts }, i) => {
  let length = 0
  const lengths = pts.slice(1).map((p, j) => (length += dist(p, pts[j])))
  const name = b < fields.length ? fields[a].name + '–' + fields[b].name : fields[a].name + '外线'
  const road = { a, b, pts, length, lengths, id: 'r' + i, i, name }
  road.innerLength = b >= fields.length ? (lengths.at(-2) ?? length) : length
  road.center = onRoad(road, road.innerLength / 2)
  return road
})
export function onRoad(r, s) {
  s = clamp(s, 0, r.length)
  const j = r.lengths.findIndex((v) => s <= v)
  const a = r.pts[j],
    b = r.pts[j + 1],
    k = (r.lengths[j] - s) / dist(a, b)
  return point(b.x + (a.x - b.x) * k, b.z + (a.z - b.z) * k)
}
// Split each link by arc length, including any bends within a section.
// The middle section inherits the legacy road id and its repair reservation.
export const sections = Array(roads.length)
function section(r, start, end, i, j) {
  const mid = (start + end) / 2
  const seg = {
    i,
    a: r.a,
    b: r.b,
    road: r.i,
    id: 'r' + i,
    name: r.name + ' · ' + (j + 1) + ' 段',
    start,
    end,
    mid,
    pts: [
      onRoad(r, start),
      ...r.pts.filter((p, k) => k > 0 && r.lengths[k - 1] > start && r.lengths[k - 1] < end),
      onRoad(r, end),
    ],
    center: onRoad(r, mid),
  }
  sections[i] = seg
  return seg
}
for (const r of roads) {
  const n = Math.max(3, Math.ceil(r.innerLength / 1300) | 1)
  r.sections = Array.from({ length: n }, (_, j) =>
    section(
      r,
      (r.innerLength * j) / n,
      (r.innerLength * (j + 1)) / n,
      j === n >> 1 ? r.i : sections.length,
      j,
    ),
  )
}
// Keep existing section ids and coordinates stable when extending the outside links.
for (const r of roads) {
  const extension = r.length - r.innerLength
  const n = Math.ceil(extension / 1300)
  for (let j = 0; j < n; j++) {
    r.sections.push(
      section(
        r,
        r.innerLength + (extension * j) / n,
        r.innerLength + (extension * (j + 1)) / n,
        sections.length,
        r.sections.length,
      ),
    )
  }
}
export function sectionAt(r, s) {
  return r.sections.find((seg) => s < seg.end) ?? r.sections.at(-1)
}
export function roadFactor(hp) {
  return hp === 0 ? 0.25 : hp === 1 ? 0.55 : 1
}
export function roadCost(r, health, start = 0, end = r.length) {
  let cost = 0
  for (const seg of r.sections) {
    const span = Math.min(seg.end, end) - Math.max(seg.start, start)
    if (span > 0) cost += span / roadFactor(health[seg.i])
  }
  return cost
}
// Every section stays traversable. Re-evaluate travel time at each junction.
export function route(from, to, health) {
  const costs = nodes.map(() => Infinity),
    first = [],
    seen = new Set()
  costs[from] = 0
  while (seen.size < nodes.length) {
    let at = -1,
      best = Infinity
    costs.forEach((c, i) => {
      if (!seen.has(i) && c < best) {
        best = c
        at = i
      }
    })
    if (at < 0 || at === to) break
    seen.add(at)
    for (const r of roads) {
      const dest = r.a === at ? r.b : r.b === at ? r.a : -1
      if (dest < 0) continue
      const cost = best + roadCost(r, health)
      if (cost < costs[dest]) {
        costs[dest] = cost
        first[dest] = first[at] ?? r.i
      }
    }
  }
  return { length: costs[to], road: first[to] }
}
export const levels = [
  { name: '常态', groups: 1, size: 2, ready: 1, interval: 25, rotation: 340, ground: '轮值' },
  { name: '戒备', groups: 2, size: 2, ready: 2, interval: 16, rotation: 310, ground: '整备' },
  { name: '警戒', groups: 2, size: 3, ready: 3, interval: 10, rotation: 285, ground: '出动' },
  { name: '紧急', groups: 3, size: 4, ready: 4, interval: 5, rotation: 255, ground: '加急响应' },
  { name: '危急', groups: 5, size: 4, ready: 1, interval: 3, rotation: 225, ground: '全面出动' },
  { name: '总动员', groups: 6, size: 5, ready: 0, interval: 1, rotation: 200, ground: '全员响应' },
]
export const labels = {
  air: '空中',
  ground: '地面',
  ...Object.fromEntries(
    Object.entries(assets)
      .filter(([, a]) => a.type === 'ground')
      .map(([id, a]) => [id, a.name]),
  ),
}
export function defensePostRole(base, slot) {
  return layout[base].pads[slot].post
}
