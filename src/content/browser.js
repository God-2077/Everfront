import { compileContent } from './compile.js'

// The renderer and navigation tables are created on first import. A new game
// gets a fresh document so no GPU resources or tick handlers survive a switch.
export let content
export let launch
export function prepare(map, scenario, assets, options) {
  const next = compileContent(map, scenario, assets)
  if (next.id !== options.id || next.revision !== options.revision) throw Error('地图清单与文件版本不匹配')
  content = next
  launch = options
}
