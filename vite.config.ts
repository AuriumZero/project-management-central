/// <reference types="vitest/config" />
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'

export const OFFLINE_FILE = 'project-management-central-offline.html'

/**
 * Folds the built page into one self-contained HTML file (script, styles and
 * icon inline), so it can be downloaded and opened from disk with no server.
 * It works on the files as written, after every other plugin has finished
 * with them: earlier, Vite's preload placeholders are still in the code.
 */
function singleFile(): Plugin {
  return {
    name: 'single-file',
    apply: 'build',
    enforce: 'post',
    writeBundle(options) {
      const dir = options.dir!
      const read = (file: string) => readFileSync(join(dir, file), 'utf8')
      const scripts: string[] = []
      let page = read('index.html').replace(/<script type="module" crossorigin src="\.?\/?([^"]+)"><\/script>\n?/g, (_m, file: string) => {
        scripts.push(read(file).replace(/<\/script/gi, '<\\/script'))
        rmSync(join(dir, file))
        return ''
      })
      // Scripts go at the end of the body, where the page's elements already exist.
      page = page.replace('</body>', () => `${scripts.map((code) => `<script type="module">${code}</script>\n`).join('')}  </body>`)
      page = page.replace(/<link rel="stylesheet" crossorigin href="\.?\/?([^"]+)">/g, (_m, file: string) => {
        const css = read(file)
        rmSync(join(dir, file))
        return `<style>${css}</style>`
      })
      const icon = readFileSync(new URL('./public/favicon.svg', import.meta.url)).toString('base64')
      page = page.replace(/href="[^"]*favicon\.svg"/, `href="data:image/svg+xml;base64,${icon}"`)
      writeFileSync(join(dir, OFFLINE_FILE), page)
      rmSync(join(dir, 'index.html'))
      rmSync(join(dir, 'assets'), { recursive: true, force: true })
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
      // Browser tests in e2e/ run with Playwright instead.
      include: ['src/**/*.test.{ts,tsx}'],
    },
  })
