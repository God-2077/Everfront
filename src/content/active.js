// Headless entry point. Each simulation process owns one immutable map.
import { readFileSync } from 'node:fs'
import { compileContent } from './compile.js'

const read = (key) =>
  JSON.parse(readFileSync(new URL('../../public/data/' + key + '.json', import.meta.url), 'utf8'))
const id = process.env.EVERFRONT_MAP || 'songling'
export const content = compileContent(read('maps/' + id), read('scenarios/' + id), read('assets'))
