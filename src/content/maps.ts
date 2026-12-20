import type { MapEntry } from '../model'

export async function data(path: string) {
  const response = await fetch('./data/' + path + '.json')
  if (!response.ok) throw Error('无法读取 ' + path + '（' + response.status + '）')
  try {
    return await response.json()
  } catch {
    throw Error(path + '.json 格式错误')
  }
}

function validEntry(m: MapEntry) {
  const pair = (v: unknown) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite)
  if (!m || !/^[a-z0-9-]+$/.test(m.id) || !m.name || !Number.isInteger(m.revision)) return false
  const { fields, bounds, roads } = m.preview ?? {}
  if (!Array.isArray(fields) || !fields.length || !pair(bounds) || bounds.some((n) => n <= 0)) return false
  const ids = new Set(fields.map((f) => f.id))
  return (
    fields.every((f) => f.name && pair(f.at)) &&
    Array.isArray(roads) &&
    roads.every(
      (road) => Array.isArray(road) && road.every((p) => (typeof p === 'string' ? ids.has(p) : pair(p))),
    )
  )
}

export async function loadList(): Promise<MapEntry[]> {
  const index = await data('maps/index')
  const maps: MapEntry[] = index?.maps
  if (
    index?.version !== 1 ||
    !Array.isArray(maps) ||
    !maps.length ||
    !maps.every(validEntry) ||
    new Set(maps.map((m) => m.id)).size !== maps.length
  )
    throw Error('地图清单无效')
  return maps
}
