// Coordinates and times are fictional game units. Shared by routing, scenery and the map.
export const groundPace = { road: 12, cross: 7, visitor: 11 }
export const X = 18000,
  Z = 12600
export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
export const dist = (a, b) => Math.sqrt((a.x - b.x) ** 2 + (a.z - b.z) ** 2)
export const point = (x, z, y = 0) => ({ x, z, y })
export const fields = [
  { name: '松岭', code: '01', x: 0, z: 0, accent: 0xf2bc4f, gate: point(-130, 140), entry: 5 },
  { name: '霜湖', code: '02', x: -9990, z: -6870, accent: 0x85cfe4, gate: point(-10010, -6840), entry: 6 },
  { name: '赤峡', code: '03', x: 10100, z: -6680, accent: 0xe89765, gate: point(10080, -6650), entry: 7 },
  { name: '南川', code: '04', x: 9890, z: 6840, accent: 0x9ad393, gate: point(9870, 6870), entry: 8 },
  { name: '云岬', code: '05', x: -10030, z: 6750, accent: 0xc1aedb, gate: point(-10050, 6780), entry: 9 },
]
export const nodes = [
  ...fields.map((b) => b.gate),
  point(-43, Z),
  point(-X, -5910),
  point(X, -5870),
  point(10100, Z),
  point(-X, 7040),
]
// Four spokes, a perimeter circuit, and five external roads. The same intermediate
// bends drive traffic and render the ribbon. Never route through a runway.
export const roads = [
  [
    0,
    1,
    [-130, 145],
    [-330, 145],
    [-760, -309],
    [-2730, -1970],
    [-4800, -2450],
    [-7010, -4660],
    [-8600, -5400],
    [-9500, -6840],
  ],
  [0, 2, [-130, 145], [264, 145], [1020, -635], [3180, -1300], [4590, -2710], [7510, -3950], [9250, -6650]],
  [0, 3, [-130, 240], [336, 619], [2230, 2220], [4420, 2800], [6640, 5120], [8550, 5670], [9370, 6870]],
  [0, 4, [-130, 385], [-915, 1257], [-3910, 2250], [-5720, 4240], [-8430, 5220], [-9660, 6780]],
  [
    1,
    2,
    [-9350, -6840],
    [-8410, -5900],
    [-5730, -4970],
    [-2260, -5460],
    [880, -7080],
    [3310, -7190],
    [5790, -4920],
    [8940, -5960],
    [9630, -6650],
  ],
  [
    2,
    3,
    [10080, -5840],
    [8050, -2920],
    [8580, -620],
    [7530, 2140],
    [9510, 4390],
    [10440, 5800],
    [10440, 6870],
  ],
  [
    3,
    4,
    [9510, 6870],
    [7060, 7740],
    [3190, 6540],
    [620, 7370],
    [-2020, 7370],
    [-4120, 6250],
    [-6730, 7180],
    [-9600, 6780],
  ],
  [4, 1, [-10050, 5880], [-8910, 4160], [-10350, 1800], [-8470, -870], [-8740, -3180], [-10010, -5560]],
  [0, 5, [-130, 1700], [-1100, 3500], [-660, 5140], [-43, 5840]],
  [1, 6, [-10580, -6840], [-11510, -5910]],
  [2, 7, [10780, -6650], [11560, -5870]],
  [3, 8, [9900, 6900], [9900, 7560], [10100, 7760]],
  [4, 9, [-10870, 6780], [-11130, 7040]],
].map(([a, b, ...via], i) => {
  const pts = [nodes[a], ...via.map(([x, z]) => point(x, z))]
  if (b >= fields.length) pts.push(point(clamp(nodes[b].x, -12000, 12000), clamp(nodes[b].z, -8400, 8400)))
  pts.push(nodes[b])
  let length = 0
  const lengths = pts.slice(1).map((p, j) => (length += dist(p, pts[j])))
  const name = b < fields.length ? fields[a].name + '–' + fields[b].name : fields[a].name + '外线'
  const road = { a, b, pts, length, lengths, id: 'r' + i, i, name }
  road.innerLength = b >= fields.length ? lengths.at(-2) : length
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
// A patrol is a tour through several distinct waypoints. The last leg
// joins the return queue. Paths are reversible and have several variants.
export const zones = [
  [-2360, -1420],
  [-6540, -3020],
  [-2710, -5170],
  [1180, -6720],
  [5490, -4210],
  [8010, -2020],
  [1880, -1820],
  [5390, 620],
  [7250, 4060],
  [3080, 5170],
  [440, 2630],
  [-3410, 5400],
  [-6650, 3920],
  [-5020, 740],
  [-9270, -160],
  [-10850, -4090],
  [-6960, -7440],
  [7310, -7010],
  [10940, -4350],
  [10630, 950],
  [10960, 4610],
  [6610, 7510],
  [-7650, 7280],
  [-11080, 3780],
  [-14800, -5250],
  [-16320, -10120],
  [-11080, -11540],
  [-5470, -10200],
  [5360, -10930],
  [11950, -11480],
  [16560, -9810],
  [15150, -4110],
  [15480, 4100],
  [16440, 9360],
  [11180, 11470],
  [5190, 10560],
  [-5500, 10950],
  [-11640, 11500],
  [-16100, 9440],
  [-15000, 4260],
].map(([x, z], i) => ({ ...point(x, z), name: 'P' + String(i + 1).padStart(2, '0') }))
export const itineraries = [
  [
    [0, 1, 2, 6],
    [6, 4, 5, 7],
    [10, 9, 8, 7],
    [13, 12, 11, 10],
    [0, 2, 3, 6],
    [7, 8, 9, 10],
  ],
  [
    [24, 25, 26, 27],
    [26, 25, 24, 14],
    [1, 0, 2, 16],
    [16, 3, 2, 1],
    [15, 14, 1, 16],
  ],
  [
    [28, 29, 30, 31],
    [19, 31, 30, 29],
    [18, 19, 7, 5],
    [17, 3, 6, 4],
    [5, 7, 19, 18],
  ],
  [
    [32, 33, 34, 35],
    [34, 33, 32, 19],
    [21, 9, 10, 8],
    [8, 7, 19, 20],
    [20, 8, 9, 21],
  ],
  [
    [36, 37, 38, 39],
    [14, 39, 38, 37],
    [22, 11, 10, 12],
    [23, 12, 11, 22],
    [12, 13, 14, 23],
  ],
]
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
  shield: '防空车',
  engineer: '工程作业车',
  truck: '运输车',
  guard: '守备坦克',
  flak: '自行高射炮车',
  fueler: '加油车',
  ammo: '弹药车',
  maint: '机务车',
}
export function sector(i) {
  const b = fields[i],
    main = i === 0
  const strips = main
    ? [
        { x: 0, z: 8, w: 64, lane: -2 },
        { x: 0, z: 22, w: 61, lane: -2 },
        { x: 0, z: -77, w: 69, lane: -86 },
        { x: 0, z: -138, w: 108, lane: -148 },
        { x: 0, z: 113, w: 108, lane: 103 },
      ]
    : [{ x: b.x, z: b.z + 6, w: 46, lane: b.z - 3 }]
  const stands = [],
    pads = [],
    sites = []
  const add = (x, z, s = 0, heli = false) => stands.push({ ...point(b.x + x, b.z + z), s, heli })
  const site = (name, x, z, kind = 'service', strip = -1, extra) => {
    const s = { ...point(b.x + x, b.z + z), name, kind, strip, id: 'b' + i + '-' + sites.length, base: i, hp: 100 }
    if (extra) Object.assign(s, extra)
    sites.push(s)
    return s
  }
  if (main) {
    for (let n = 0; n < 7; n++) add(-37 + n * 4.6, -9)
    for (const x of [4, 13, 26, 35]) add(x, -9.5)
    for (const x of [-63, -54, 49, 58]) add(x, -9)
    for (let j = 0; j < 12; j++) add(-38.5 + j * 7, -93, 2)
    for (const k of [3, 4]) for (let j = 0; j < 18; j++) add(-85 + j * 10, k === 3 ? -156 : 95, k)
    for (const z of [32, 38, 44]) for (const x of [11, 17, 23, 29]) add(x, z, 0, true)
    for (const x of [-39, -33, -27, -21, -15])
      site('机堡 ' + [-39, -33, -27, -21, -15].indexOf(x) + 1, x, -22, 'service', -1, { model: 'shelter', w: 4.4, d: 5.6 })
    site('大型机库', 4.5, -23.8, 'service', -1, { model: 'hangar', size: 'big', w: 11, d: 9 })
    site('维修机库', 17.5, -23, 'service', -1, { model: 'hangar', size: 'medium', w: 8.6, d: 7.4 })
    site('指挥塔', -7, -36.5, 'service', -1, { model: 'tower' })
    site('勤务中心', -24, -37.5, 'service', -1, { model: 'ops', w: 8, d: 5, h: 1.8 })
    site('燃料站', -43, -40, 'service', -1, { model: 'fuel' })
    site('消防站', -4, 32, 'service', -1, { model: 'fire', w: 6, d: 4.5, h: 2 })
    for (const [x, z] of [
      [-12, 35],
      [-2, -50],
      [44, -14],
      [-56, -16],
      [72, -12],
      [-12, 61],
      [30, -52],
      [-74, 4],
      [60, -20],
      [-14, 50],
      [-68, -101],
      [68, -101],
      [72, 44],
      [-72, -35],
    ])
      pads.push(point(x, z))
  } else {
    for (let j = 0; j < 14; j++) add(-39 + j * 6, -10)
    for (const x of [20, 27]) add(x, 19, 0, true)
    for (const [x, z] of [
      [-41, -18],
      [43, -18],
      [-40, 20],
      [39, 20],
    ])
      pads.push(point(b.x + x, b.z + z))
  }
  if (main) {
    for (const z of [-165, 94]) for (const x of [-118, 118]) pads.push(point(x, z))
    for (const [label, z0] of [
      ['北港', -171],
      ['南港', 85],
    ]) {
      for (let n = 0; n < 10; n++) site(label + '机库 ' + (n + 1), -81 + n * 18, z0, 'hangar')
      site(label + '塔台', 97, z0, 'tower')
      site(label + '仓库', -97, z0, 'depot')
    }
  }
  const posts = pads.length
  for (let j = 0; j < (main ? 27 : 10); j++)
    pads.push(
      point(
        b.x + (main ? -80 + (j % 9) * 7.4 : (j >= 5 ? 18 : -15) + (j % 5) * 5.8),
        b.z + (main ? 45 + Math.floor(j / 9) * 8 : j >= 5 ? 43 : 21),
      ),
    )
  const annex = main ? -108 : -19
  for (const [n, x] of (main ? [-35, -21, -7, 7, 21, 35] : [-21, -7, 7]).entries())
    site((main ? '北区机库 ' : '机库 ') + (n + 1), x, annex, 'hangar')
  site(main ? '北区塔台' : '指挥塔', main ? 51 : 25, annex, 'tower')
  site('物资仓库', main ? -52 : -34, annex, 'depot')
  site('动力站', main ? 61 : 34, annex, 'power')
  strips.forEach((s, k) => site(['09L', '09R', '09N', '08N', '08S'][k] + ' 跑道', 0, s.z - b.z, 'strip', k))
  site('雷达站', main ? 16 : 49, main ? -38 : -32, 'radar')
  site('防空阵地', main ? 85 : -32, main ? 16 : 21, 'battery')
  const yard = main ? 155 : 80
  site('车辆维修厂', yard, -24, 'shop')
  site('储油站', yard, 0, 'fuel')
  site('弹药库', yard, 23, 'store')
  const bays = Array.from({ length: main ? 9 : 3 }, (_, j) =>
    point(b.x + yard - 12 - Math.floor(j / 3) * 5, b.z - 13 + (j % 3) * 11),
  )
  const L = { strips, stands, pads, sites, posts, bays, yard, obstacles: [] }
  if (main) {
    L.fence = [
      [-150, -170],
      [-136, -184],
      [158, -184],
      [172, -170],
      [172, 126],
      [158, 140],
      [-136, 140],
      [-150, 126],
    ]
    L.gate = { seg: 5, x: -130, half: 6, out: [0, 1] }
    L.towers = [0, 1, 3, 4, 6, 7]
    L.slabs = [
      { x0: -44, z0: -30, x1: 44, z1: -3.1, y: 0.032, c: 0x8d8c86 },
      { x0: -67.2, z0: -17.6, x1: -44, z1: -3.1, y: 0.032, c: 0x8d8c86 },
      { x0: 44, z0: -27, x1: 67.2, z1: -3.1, y: 0.032, c: 0x8d8c86 },
      { x0: 7.5, z0: 28.5, x1: 32.5, z1: 47.5, y: 0.032, c: 0x8d8c86 },
      { x0: -85, z0: 41, x1: -17, z1: 65, y: 0.028, c: 0x777c70 },
      { x0: 130, z0: -33, x1: 165, z1: 34, y: 0.025, c: 0x737979 },
      { x0: -7.5, z0: 25.1, x1: -0.5, z1: 29.7, y: 0.034, c: 0x8d8c86 },
    ]
    L.roads = [
      [[-130, 140], [-130, 72], [-118, 66]],
      [[-118, 66], [128, 66]],
      [[-118, 66], [-118, -31]],
      [[-118, -31], [118, -31]],
      [[128, 66], [118, 58], [118, -165]],
      [[-60, -101.5], [118, -101.5]],
      [[-92, -164.5], [118, -164.5]],
      [[5.5, 66], [5.5, 28.5], [0, 26.7]],
      [[128, 66], [128, 38], [134, 34]],
    ]
    L.garages = [
      [-54, -36, 3.6, 3.6, 'e', 2.6],
      [69, -22, 3.4, 3.6, 'e', 1.6],
      [62, 56, 3.4, 3.4, 'e', 1.0],
    ]
    L.fuel = [
      { x: -49, z: -39.5 },
      { x: -43, z: -42.7 },
      { x: -37, z: -39.5 },
    ]
    L.fuelR = 1.85
    L.pump = { x: -43, z: -36.5, w: 3.2, d: 2.2, h: 1.6 }
    L.masts = [
      [-30.1, -12.6, -32, -4],
      [30.9, -12.6, 28, -4],
      [-48, -12, -54, -14],
      [62.3, -12, 56, -8],
      [34.5, 31, 22, 38],
    ]
    L.skyLights = [
      [72, 14],
      [96, 30],
      [-112, 42],
      [-112, -20],
    ]
    L.structures = []
    for (const d of [-1, 1])
      for (const x of [90, 103])
        for (const z of [-46, -7, 32]) L.structures.push({ kind: 'warehouse', x: d * x, z, w: 8, d: 10, h: 2.3 })
    for (const [x, z] of [
      [150, -52],
      [150, -70],
      [150, -88],
      [-132, -54],
      [-132, -72],
      [-132, -90],
    ])
      L.structures.push({ kind: 'containers', x, z })
    for (const [x, z] of [
      [150, -39],
      [-132, -36],
    ])
      L.structures.push({ kind: 'tanks', x, z })
    L.structures.push(
      { kind: 'drone', x: 27.5, z: -21.6, w: 4.6, d: 4.4 },
      { kind: 'drone', x: 33.5, z: -21.6, w: 4.6, d: 4.4 },
      { kind: 'building', role: 'atc', x: 4, z: -38, w: 6, d: 4, h: 2.2, c: 0x948f83 },
      { kind: 'building', role: 'maint', x: 30, z: -38, w: 6, d: 4.5, h: 1.8, c: 0x878c80 },
      { kind: 'barracks', x: 56, z: 34, w: 9, d: 4, h: 2.2 },
      { kind: 'barracks', x: 56, z: 48, w: 9, d: 4, h: 2.2 },
    )
  }
  const push = (arr, p, kind) => {
    for (const q of arr) L.obstacles.push({ ...q, id: p.id, kind: p.kind || kind })
  }
  for (const p of sites) {
    if (p.kind === 'strip') continue
    const m = p.model || p.kind
    if (m === 'shelter') push([{ x: p.x, z: p.z + 0.25, a: 2.75, b: 3.35 }], p)
    else if (m === 'hangar' || p.kind === 'hangar' || p.kind === 'shop') {
      const big = p.size === 'big',
        med = p.size === 'medium'
      const arr = [{ x: p.x, z: p.z, a: big ? 5.65 : med ? 4.45 : 5.15, b: big ? 4.7 : med ? 3.9 : 3.7 }]
      if (big) arr.push({ x: p.x - 3.85, z: p.z - 5.1, a: 1.8, b: 0.65 })
      else if (med) arr.push({ x: p.x - 3.01, z: p.z - 4.3, a: 1.4, b: 0.65 })
      else if (p.kind === 'shop') arr.push({ x: p.x + 6.4, z: p.z, a: 2.15, b: 2.95 })
      push(arr, p)
    } else if (p.kind === 'tower' || m === 'tower') push([{ x: p.x - 0.45, z: p.z, a: 2.0, b: 1.4 }], p)
    else if (m === 'ops') push([{ x: p.x, z: p.z, a: 4.15, b: 2.65 }], p)
    else if (m === 'fire') push([{ x: p.x, z: p.z, a: 3.15, b: 2.4 }], p)
    else if (p.model === 'fuel')
      push(
        [
          ...L.fuel.map((q) => ({ x: q.x, z: q.z, a: L.fuelR + 0.1, b: L.fuelR + 0.1 })),
          { x: L.pump.x, z: L.pump.z, a: L.pump.w / 2 + 0.15, b: L.pump.d / 2 + 0.15 },
        ],
        p,
      )
    else if (p.kind === 'radar') push([{ x: p.x, z: p.z, a: 1.6, b: 1.6 }], p)
    else if (p.kind === 'battery') push([{ x: p.x, z: p.z, a: 2.6, b: 2.6 }], p)
    else if (p.kind === 'depot' || p.kind === 'power') push([{ x: p.x, z: p.z, a: 3.15, b: 2.65 }], p)
    else if (p.kind === 'fuel') push([{ x: p.x, z: p.z, a: 4.9, b: 2.3 }], p)
    else if (p.kind === 'store') push([{ x: p.x, z: p.z, a: 4.9, b: 3.35 }], p)
  }
  for (const s of L.structures || []) {
    if (s.kind === 'containers') L.obstacles.push({ x: s.x, z: s.z, a: 2.2, b: 7.2, kind: s.kind })
    else if (s.kind === 'tanks') L.obstacles.push({ x: s.x, z: s.z, a: 7, b: 3.7, kind: s.kind })
    else L.obstacles.push({ x: s.x, z: s.z, a: s.w / 2 + 0.15, b: s.d / 2 + 0.15, kind: s.kind })
  }
  for (const [x, z, w, d] of L.garages || []) L.obstacles.push({ x, z, a: w / 2 + 0.2, b: d / 2 + 0.2, kind: 'garage' })
  if (!main) {
    L.obstacles.push(
      { x: b.x - 19.4, z: b.z + 14, a: 8.4, b: 3.3, kind: 'yard' },
      { x: b.x + 7.75, z: b.z + 14, a: 6.75, b: 3.2, kind: 'yard' },
    )
  }
  return L
}
export const layout = fields.map((_, i) => sector(i))
