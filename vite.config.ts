import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

/** The page opens with the 3D view and the figures, so index.html names their code, instead of the browser finding out once the page's own code runs. */
function preloadParts(): Plugin {
  let base = '/'
  return {
    name: 'preload-parts',
    apply: 'build',
    configResolved(c) { base = c.base },
    transformIndexHtml: {
      order: 'post',
      handler(_, { bundle = {} }) {
        const chunks = Object.values(bundle).filter(c => c.type === 'chunk'), files = new Set<string>()
        const add = (file: string) => {
          const c = chunks.find(q => q.fileName === file)
          if (!c || c.isEntry || files.has(file)) return
          files.add(file); c.imports.forEach(add)
        }
        chunks.filter(c => /\/(Lot3D|Results)\.tsx$/.test(c.facadeModuleId ?? '')).forEach(c => add(c.fileName))
        return [...files].map(f => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: base + f }, injectTo: 'head' as const }))
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadParts()],
  test: { environment: 'node', include: ['src/**/*.test.ts'] },
})
