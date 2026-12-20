// Pure conversion shared by the browser and the headless simulation. Indices
// exist only inside a loaded world. Save compatibility is scoped to its revision.
function check(ok, message) {
  if (!ok) throw Error('地图数据错误 · ' + message)
}
const finite = (...values) => values.every(Number.isFinite)
const position = ([x, z]) => ({ x, z, y: 0 })
const index = (n, list) => Number.isInteger(n) && n >= 0 && n < list.length

export function compileContent(map, scenario, assets) {
  check(
    [map, scenario, assets].every((v) => v?.version === 1),
    '不支持的数据格式',
  )
  check(map.id && scenario.map === map.id && Number.isInteger(map.revision), '开局配置与地图不匹配')
  const types = assets.types
  for (const [id, def] of Object.entries(types)) {
    check(def.model && def.name && def.hp > 0 && Array.isArray(def.capabilities), '资源 ' + id)
    if (def.type !== 'facility' || id === 'battery')
      check(
        finite(
          def.pace,
          def.accel,
          def.turnScale,
          def.tank,
          def.burn,
          def.maxArcs,
          def.maxRounds,
          def.capacity,
        ),
        '单位属性 ' + id,
      )
    if (def.type === 'air')
      check(def.airframe?.scale > 0 && def.taxiRadius > 0 && def.halfSpan > 0, '机型参数 ' + id)
    if (def.type === 'facility' && id !== 'strip') check(def.footprint?.length === 2, '设施范围 ' + id)
  }
  check(Array.isArray(map.terrain?.lakes) && Array.isArray(map.terrain?.ridges), '地形数据缺失')
  const [X, Z] = map.bounds
  const inside = (x, z) => finite(x, z) && Math.abs(x) <= X && Math.abs(z) <= Z
  check(finite(X, Z) && X > 0 && Z > 0 && map.fields.length > 0, '地图边界或机场缺失')
  const ordered = [...map.fields].sort((a, b) => Number(b.id === map.primary) - Number(a.id === map.primary))
  const ids = new Map(ordered.map((f, i) => [f.id, i]))
  check(
    ids.size === ordered.length && ids.has(map.primary) && !ids.has('outside'),
    '主机场缺失或机场标识重复',
  )
  const zones = map.zones.map(([x, z], i) => {
    check(inside(x, z), '航点越界')
    return { x, z, y: 0, name: 'P' + String(i + 1).padStart(2, '0') }
  })
  const layout = [],
    deployment = []
  const fields = ordered.map((f, i) => {
    const [x, z] = f.at
    const L = map.layouts[f.layout]
    const b = scenario.bases.find((b) => b.field === f.id)
    const assert = (ok, why) => check(ok, f.name + ' · ' + why)
    assert(inside(x, z) && L?.strips.length && b && b.side === 'blue', '机场或开局配置无效')
    assert(
      f.tours.length && f.tours.every((tour) => tour.length >= 2 && tour.every((k) => index(k, zones))),
      '巡逻航线无效',
    )
    const at = (p) => {
      assert(inside(x + p.x, z + p.z), '坐标越界')
      return { ...p, x: x + p.x, z: z + p.z, y: 0 }
    }
    const [west, east, north, south] = L.perimeter
    assert(
      finite(west, east, north, south, L.yard, L.apron.link) &&
        west < east && north < south && inside(x + west, z + north) && inside(x + east, z + south),
      '机场范围无效',
    )
    const { paving = [], drives = [], view, repairX } = L
    assert(
      [...paving, ...drives].every((line) => line.length === 4 && finite(...line)) &&
        (!view || (view.length === 4 && finite(...view) && view[2] > 0)) &&
        (repairX == null || finite(repairX)),
      '机场道路或视角无效',
    )
    const strips = L.strips.map((p) => {
      assert(
        p.w > 0 && finite(p.lane) && inside(x + p.x - p.w, z + p.z) && inside(x + p.x + p.w, z + p.z),
        '跑道无效',
      )
      assert(!p.divert || p.divert.every((k) => index(k, L.strips)), '备降跑道不存在')
      return { ...at(p), lane: z + p.lane, connector: x + (p.connector ?? L.apron.link) }
    })
    if (L.detail) {
      assert(
        i === 0 && strips[0].paired && strips[1]?.paired && strips[0].lane === strips[1].lane,
        '双跑道主停机坪需要两条共用滑行道的跑道',
      )
    }
    assert(
      strips.every((s, k) => !s.paired || (L.detail && k < 2)),
      '共用跑道配置无效',
    )
    const sites = [...L.sites, ...L.strips.map((p, strip) => ({ ...p, type: 'strip', strip }))]
      .map((p) => {
        const def = types[p.type]
        assert(p.id && def?.type === 'facility', '设施类型无效 ' + p.type)
        return {
          ...at({ x: p.x, z: p.z }),
          name: p.name,
          type: p.type,
          kind: def.kind,
          strip: p.strip ?? -1,
          id: f.id + '-' + p.id,
          base: i,
          hp: def.hp,
        }
      })
      .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }))
    assert(new Set(sites.map((p) => p.id)).size === sites.length, '设施标识重复')
    const stands = L.stands.map(at),
      pads = L.pads.map(at),
      bays = L.bays.map(at)
    assert(stands.length && pads.length && stands.every((p) => index(p.s, strips)), '机位引用未知跑道')
    const posts = pads.filter((p) => p.post).length
    assert(
      pads.every((p, k) => (k < posts ? types[p.post]?.type === 'ground' : !p.post)),
      '防空车位无效',
    )
    assert(
      b.staff.length === bays.length &&
        b.staff.every((id) => ['fueler', 'ammo', 'maint'].includes(id) && types[id]?.type === 'ground'),
      '保障位与保障车不匹配',
    )
    const used = new Set()
    const strength = { air: 0, ground: 0 }
    for (const { type, slot } of b.units) {
      const def = types[type]
      assert(def && ['air', 'ground'].includes(def.type), '单位类型无效 ' + type)
      const air = def.type === 'air'
      const key = def.type + slot
      assert(!used.has(key) && index(slot, air ? stands : pads), '重复或无效的停放位置 ' + key)
      assert(!air || stands[slot].heli === def.capabilities.includes('rotor'), '机位类型不匹配 ' + slot)
      used.add(key)
      strength[def.type]++
    }
    for (const p of b.patrol) {
      assert(
        used.delete('air' + p.slot) &&
          index(p.tour, f.tours) &&
          inside(p.x, p.z) &&
          finite(p.y, p.h, p.duration),
        '开局巡逻无效',
      )
    }
    assert(
      finite(b.fuel, b.ammo, b.control, b.fuelCapacity, b.ammoCapacity) &&
        b.fuel <= b.fuelCapacity &&
        b.ammo <= b.ammoCapacity &&
        b.fuel >= 0 &&
        b.ammo >= 0,
      '初始物资无效',
    )
    deployment.push({ ...b, strength })
    layout.push({
      strips,
      sites,
      stands,
      pads,
      bays,
      posts,
      perimeter: L.perimeter,
      view,
      repairX: repairX ?? west + 5,
      skyLights: (L.skyLights ?? []).map((p) => at(position(p))),
      paving,
      drives,
      junction: z + (L.detail?.junction ?? L.apron.z),
      yard: L.yard,
      decor: L.decor.map(at),
      detail: L.detail,
      apron: { ...at(L.apron), link: x + L.apron.link },
    })
    const entry = position(f.entry)
    assert(
      inside(entry.x, entry.z) && (Math.abs(entry.x) === X || Math.abs(entry.z) === Z),
      '外援入口必须在边界上',
    )
    const gate = at(position(f.gate))
    return { id: f.id, name: f.name, code: f.code, accent: f.accent, x, z, gate, entry: i + ordered.length }
  })
  check(scenario.bases.length === fields.length, '开局机场数量不符')
  const nodes = [...fields.map((f) => f.gate), ...ordered.map((f) => position(f.entry))]
  const links = map.roads.map(({ from, to, via }, i) => {
    const a = ids.get(from),
      b = to === 'outside' ? fields[a]?.entry : ids.get(to)
    check(a != null && b != null && a !== b, '道路端点无效')
    if (to === 'outside') {
      check(fields[a].access == null, '外援道路重复')
      fields[a].access = i
    }
    const pts = [nodes[a], ...via.map(position), nodes[b]]
    check(
      pts.every((p, j) => inside(p.x, p.z) && (!j || pts[j - 1].x !== p.x || pts[j - 1].z !== p.z)),
      '道路坐标无效',
    )
    return { a, b, pts }
  })
  const connected = new Set([0])
  for (const at of connected)
    for (const r of links) {
      if (r.a === at) connected.add(r.b)
      if (r.b === at) connected.add(r.a)
    }
  check(connected.size === nodes.length, '机场或外援入口缺少连接道路')
  return {
    id: map.id,
    revision: map.revision,
    types,
    terrain: map.terrain,
    X,
    Z,
    fields,
    layout,
    deployment,
    nodes,
    links,
    zones,
    itineraries: ordered.map((f) => f.tours),
  }
}
