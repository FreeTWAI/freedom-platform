import { dirname,join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const appRoot = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  root: appRoot,
  // Hooks and the renderer must share one React instance, even with nested dependencies.
  resolve: { dedupe: ['react', 'react-dom'] },
  // Vite normally bundles a worker separately, duplicating Three and the dish renderer.
  // Emit it in the page graph for shared hashed imports. Dev keeps Vite's source URL.
  plugins: [{
    name: 'dish-worker-entry',
    apply: 'build',
    enforce: 'pre',
    config({build}) {
      // Only the portal uses this split. Standalone art captures require strict entry signatures.
      const input = build?.rolldownOptions?.input
      if (!input || typeof input !== 'object' || !('index' in input)) return
      // Keep the lobby's shared game data together without pulling React into the worker.
      const codeSplitting = {groups: [{
        name: 'game-rules',
        test: /\/games\/(?:cooking\/(?:catalog|market-domain|ingredient-visuals)|party\/domain)\.ts$/,
        includeDependenciesRecursively: false,
      }]}
      return {build:{rolldownOptions:{output:{codeSplitting}}}}
    },
    transform(source,id) {
      if (!id.endsWith('/games/cooking/dish-preview-worker.ts')) return
      const url = "new URL('./dish-worker.ts',import.meta.url)"
      if (!source.includes(url)) this.error('Missing dish worker URL')
      const ref = this.emitFile({type:'chunk', name:'dish-worker', id:join(dirname(id),'dish-worker.ts')})
      return source.replace(url, `import.meta.ROLLUP_FILE_URL_${ref}`)
    },
  }],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rolldownOptions: {
      input: {journal:join(appRoot,'src/journal/main.tsx'),index:join(appRoot,'index.html'),'skill-social':join(appRoot,'src/skill-social.tsx'),storefront:join(appRoot,'src/storefront/main.tsx'),'storefront-gallery':join(appRoot,'src/storefront/gallery.ts'),'storefront-variants':join(appRoot,'src/storefront/variants.ts')},
      output: {entryFileNames: chunk=>chunk.name==='journal'||chunk.name==='skill-social'||chunk.name==='storefront'||chunk.name==='storefront-gallery'||chunk.name==='storefront-variants'?`assets/${chunk.name}.js`:'assets/[name]-[hash].js'},
    },
  },
  server: {
    host: '127.0.0.1',
    proxy: {
      '/api': { target: 'http://127.0.0.1:4310', changeOrigin: true },
      '/public': { target: 'http://127.0.0.1:4310', changeOrigin: true },
    },
  },
  preview: {
    host: '127.0.0.1',
  },
})
