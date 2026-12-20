import type { Graphics } from '../model'
export function prepare(
  map: unknown,
  scenario: unknown,
  assets: unknown,
  options: { id: string; revision: number; fresh: boolean; graphics: Partial<Graphics> },
): void
