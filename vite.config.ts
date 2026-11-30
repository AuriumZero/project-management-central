/// <reference types="vitest/config" />
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

export const OFFLINE_FILE = 'project-management-central-offline.html'

/**
 * Folds the built page into one self-contained HTML file (script, styles and
 * icon inline), so it can be downloaded and opened from disk with no server.
 */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const html = bundle['index.html']
      if (!html || html.type !== 'asset') return
      let page = String(html.source)
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && item.isEntry) {
          const script = item.code.replace(/<\/script/gi, '<\\/script')
          page = page.replace(new RegExp(`<script type="module" crossorigin src="[^"]*${name}"></script>\\n?`), '')
          page = page.replace('</body>', () => `<script type="module">${script}</script>\n  </body>`)
        } else if (item.type === 'asset' && name.endsWith('.css')) {
          page = page.replace(new RegExp(`<link rel="stylesheet" crossorigin href="[^"]*${name}">`), () => `<style>${String(item.source)}</style>`)
        } else continue
        delete bundle[name]
      }
      const icon = readFileSync(new URL('./public/favicon.svg', import.meta.url)).toString('base64')
      page = page.replace(/href="[^"]*favicon\.svg"/, `href="data:image/svg+xml;base64,${icon}"`)
      delete bundle['index.html']
      this.emitFile({ type: 'asset', fileName: OFFLINE_FILE, source: page })
    },
  }
}

// The app is served from https://auriumzero.github.io/project-management-central/
// `vite build --mode offline` makes the single-file copy instead.
export default defineConfig(({ mode }) => mode === 'offline'
  ? {
    base: './',
    publicDir: false,
    plugins: [react(), singleFile()],
    build: { outDir: 'dist-offline', rolldownOptions: { output: { inlineDynamicImports: true } } },
  }
  : {
    base: '/project-management-central/',
    plugins: [react()],
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setup.ts'],
    },
  })
