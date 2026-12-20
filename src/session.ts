import type { Graphics } from './model'

// The original slot belongs exclusively to the first map, including pre-map saves.
export const saveKey = (id: string) => (id === 'songling' ? 'everfront.region.3' : 'everfront.map.' + id)
const graphicsKey = 'everfront.graphics'
export const graphicsDefaults: Graphics = { quality: 'high', distance: 'far', bloom: true, shadows: true }

export function readGraphics(): Partial<Graphics> {
  try {
    const raw = JSON.parse(localStorage.getItem(graphicsKey) ?? '{}')
    const graphics: Partial<Graphics> = {}
    if (['low', 'high', 'ultra', 'auto'].includes(raw.quality)) graphics.quality = raw.quality
    if (['normal', 'far', 'ultra'].includes(raw.distance)) graphics.distance = raw.distance
    if (typeof raw.shadows === 'boolean') graphics.shadows = raw.shadows
    if (typeof raw.bloom === 'boolean') graphics.bloom = raw.bloom
    return graphics
  } catch {
    return {}
  }
}

export function saveGraphics(key: string, value: boolean | string) {
  if (!Object.hasOwn(graphicsDefaults, key)) return
  try {
    localStorage.setItem(graphicsKey, JSON.stringify({ ...readGraphics(), [key]: value }))
    return true
  } catch {
    return false
  }
}

export function readProgress(id: string) {
  try {
    const saved = localStorage.getItem(saveKey(id))
    if (saved === null)
      return id === 'songling' && localStorage.getItem('everfront.world.1') !== null ? '旧版存档' : null
    const { t } = JSON.parse(saved)
    if (!Number.isFinite(t)) return '存档待检查'
    return '第 ' + (1 + Math.floor((33360 + 8 * t) / 86400)) + ' 天'
  } catch {
    return '存档待检查'
  }
}
