export type Mission = 'air' | 'ground' | 'mixed'
export type Order = Exclude<Mission, 'mixed'>
export type Panel = 'roster' | 'order' | 'raid' | 'settings' | 'log' | 'guide' | 'region' | 'radar' | null
export type UnitType = 'air' | 'ground' | 'building' | 'enemy' | 'crew'
export interface Unit {
  kind?: Order
  mission?: string
  actions: string[]
  resources: {
    health: number
    fuel: number
    tank: number
    rounds: number
    maxRounds: number
    bombs?: number
    maxBombs?: number
    arcs: number
    maxArcs: number
    capacity: number
    stock: number
    wing?: number
    job: { text: string; pct: number; eta: number | null } | null
  } | null
  id: string
  type: UnitType
  name: string
  sub: string
  status: string
  lost?: boolean
  hidden?: boolean
  hp?: number
  air?: boolean
  launch?: boolean
  recover?: boolean
  height: number
  base: number
  x: number
  z: number
}
export interface EventLine {
  text: string
  tone: 'repair' | 'air' | 'warn' | 'ok' | 'info'
  time: string
  id: number
}
export interface Settings {
  pressure: number
  autoSupply: boolean
  autoFlight: boolean
  season: string
  weather: string
  light: string
  labels: boolean
  shadows: boolean
  bloom: boolean
  quality: string
  distance: string
}
export interface Station {
  occupied: boolean
  control: number
  relief: number
  recovery: string
  fuel: number
  ammo: number
  repairs: number
  supplies: number
  staff: number
  depots: { name: string; hp: number }[]
  name: string
  levelName: string
  open: boolean
  trapped: number
  assigned: number
  forming: number
  unassigned: number
  supporting: number
  lift: (number | null)[]
  level: number
  floor: number
  threat: number
  air: number
  groundCount: number
  airborne: number
  wings: number
  standby: number
  radar: number
  watch: number
  flak: number
  engineers: number
  reserves: number
  ready: number
  size: number
  groups: number
  rotation: number
  interval: number
  ground: string
  room: Record<Order, number>
  transferRoom: Record<Order, number>
  available: Record<Order, number>
  eta: Record<Order, number>
}
export interface World {
  raidTypes: Record<Order, Record<string, string>>
  roomRed: Record<Order, number>
  mode: 'observe' | Order
  chosen: string[]
  fixed: boolean
  elevation: number
  pending: string | null
  radius: number
  radar: {
    show: boolean
    side: string
    base: string
    radar: boolean
    e3: boolean
    air: boolean
    ground: boolean
  }
  bases: Station[]
  groups: {
    id: number
    title: string
    base: number
    phase: string
    side: string
    source: string
    split: boolean
    count: number
    focus: string | null
    response: { id: number; count: number; active: number; engaged: number; title: string; focus: string }[]
  }[]
  commandBase: number
  saveBlocked: boolean
  saveVersion: number
  selected: number
  wide: boolean
  transitLoss: number
  roads: { id: string; name: string; health: number; job?: number }[]
  list: Unit[]
  focus: string | null
  cameraAngle: number
  zoom: number
  aircraft: number
  airborne: number
  ground: number
  groundTotal: number
  total: number
  facilities: number
  damaged: number
  losses: string[]
  flying: number
  day: number
  clock: string
  weather: string
  night: boolean
  settings: Settings
  events: EventLine[]
  recall: boolean
  paused: boolean
  speed: number
  toast: EventLine | null
  raid: string | null
  threats: number
  raidTime: number
  runway: string | null
  orders: {
    id: number
    base: number
    from: number
    batch?: number
    kind: Order
    count: number
    seconds: number
    members: number[]
    via?: string
    transport?: number
    lost: number
    total: number
    arrived: number
  }[]
  room: Record<Order, number>
  backend: string
  hidden: boolean
  fps: number
  calls: number
}

export type Graphics = Pick<Settings, 'quality' | 'distance' | 'shadows' | 'bloom'>
export interface MapEntry {
  id: string
  name: string
  description: string
  revision: number
  preview: {
    bounds: [number, number]
    fields: { id: string; name: string; at: [number, number] }[]
    roads: (string | [number, number])[][]
  }
}
