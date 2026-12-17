declare module 'virtual:airfield' {
  export function start(fn: (world: import('./model').World) => void): Promise<void>
  export function command(
    action: string,
    arg?: string | number,
    value?:
      | string
      | number
      | boolean
      | { from: number; count: number; via?: string }
      | {
          mix?: Record<string, number>
          escort?: boolean
          size: number
          objective: string
          side?: string
          formation?: string
          air: number
          ground: number
        },
  ): void
}
