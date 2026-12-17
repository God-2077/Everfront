import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from '@playwright/test'

// The renderer was internalised so a clean checkout works without Reference/. This
// guard keeps a future edit from quietly reintroducing a build-time import.
function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const file = join(dir, name)
    return statSync(file).isDirectory() ? sourceFiles(file) : [file]
  })
}

test('the renderer does not import the Reference directory', () => {
  const code = sourceFiles('src')
    .filter((file) => /\.(js|ts|tsx)$/.test(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
  expect(code).not.toMatch(/Reference\//)
  expect(readFileSync('vite.config.js', 'utf8')).not.toMatch(/Reference\/air-base-wallpaper/)
})
