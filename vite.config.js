import { defineConfig } from 'vite'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The legacy renderer is now part of this project. Its classic scripts share lexical
// bindings, so they are concatenated in dependency order into one isolated ESM scope.
// Nothing under Reference/ is read at build or run time.
const legacy = [
  'core',
  'models',
  'base',
  'terrain',
  'airframes',
  'aircraft-types',
  'effects',
  'weather',
  'groundops',
  'combat-visuals',
  'host',
]
const game = ['landscape','structures', 'world', 'fleet', 'dispatch', 'observer', 'runtime']

export default defineConfig({
  base: './',
  resolve: { alias: { '../content/active.js': resolve('src/content/browser.js') } },
  plugins: [
    {
      name: 'everfront-airfield',
      handleHotUpdate({ file, server }) {
        if (!file.replaceAll('\\', '/').includes('/src/engine/')) return
        const mod = server.moduleGraph.getModuleById('\0virtual:airfield')
        if (!mod) return
        server.moduleGraph.invalidateModule(mod)
        server.ws.send({ type: 'full-reload' })
        return []
      },
      resolveId(id) {
        if (id === 'virtual:airfield' || id === 'virtual:renderer') return '\0' + id
      },
      load(id) {
        const read = (file) => {
          const path = resolve(file + '.js')
          this.addWatchFile(path)
          return readFileSync(path, 'utf8')
        }
        if (id === '\0virtual:renderer')
          return [
            "import * as THREE_NS from 'three/webgpu'",
            "import * as TSL from 'three/tsl'",
            "import { bloom } from 'three/addons/tsl/display/BloomNode.js'",
            "import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js'",
            'const THREE = { ...THREE_NS, TSL, bloom, ClusteredLighting }',
            'export default THREE',
          ].join('\n')
        if (id === '\0virtual:airfield')
          return [
            'import THREE from "virtual:renderer";',
            'import * as mapSim from "/src/sim/region.js";',
            'import { launch } from "/src/content/browser.js";',
            'import { saveKey, saveGraphics } from "/src/session.ts";',
            ...legacy.map((file) => read('src/engine/legacy/' + file)),
            ...game.map((file) => read('src/engine/' + file)),
          ].join('\n;\n')
      },
    },
  ],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id === '\0virtual:renderer') return 'three-r187'
          if (id === '\0virtual:airfield') return 'airfield'
        },
      },
    },
  },
})
