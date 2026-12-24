// Builds the whole app as a site that needs no server: npx vite build -c vite.browser.config.js
// The prepared map data goes next to it afterwards, as dist-browser/browser-data/nepal/.
import { copyFileSync } from 'node:fs'
import path from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const file = (name) => path.resolve(__dirname, name)

/** Every import of api/client.js gets browser/client.js instead. */
const browserClient = {
  name: 'browser-client',
  enforce: 'pre',
  resolveId(source) {
    return /\/api\/client(\.js)?$/.test(source) ? file('src/browser/client.js') : null
  },
}

const TILES = [
  'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org', 'https://services.arcgisonline.com',
  'https://server.arcgisonline.com', 'https://*.tile.opentopomap.org', 'https://maps.meteor-project.org',
].join(' ')

/** Tells the browser to refuse anything the site does not use itself. GitHub Pages cannot send this as a header. */
const securityPolicy = {
  name: 'security-policy',
  transformIndexHtml(html) {
    const policy = [
      "default-src 'self'", "script-src 'self'", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'",
      "form-action 'none'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com", `img-src 'self' data: blob: ${TILES}`,
      `connect-src 'self' data: blob: ${TILES}`,
    ].join('; ')
    const charset = '<meta charset="UTF-8" />' // must stay first; everything after the policy obeys it
    if (!html.includes(charset)) throw new Error('index.html has changed: the security policy could not be added.')
    return html.replace(charset, `${charset}\n    <meta http-equiv="Content-Security-Policy" content="${policy}" />`)
  },
}

/** public/ holds gigabytes of test map data, so only the icons are copied from it. */
const copyIcons = {
  name: 'copy-icons',
  writeBundle({ dir }) {
    for (const name of ['icon-small.png', 'icon-large.webp']) copyFileSync(file(`public/${name}`), path.join(dir, name))
  },
}

export default defineConfig({
  base: './', // works from any folder, as on GitHub Pages
  plugins: [browserClient, react(), copyIcons, securityPolicy],
  worker: { format: 'es' },
  // Both limits are the same as MAX_AREA_KM2 in src/browser/data.js.
  define: {
    'import.meta.env.VITE_MAX_AREA_KM2': JSON.stringify('15000'),
    'import.meta.env.VITE_MAX_GRID_KM2': JSON.stringify('15000'),
    'import.meta.env.VITE_NO_SERVER': JSON.stringify('1'),
  },
  build: { outDir: 'dist-browser', copyPublicDir: false },
})
