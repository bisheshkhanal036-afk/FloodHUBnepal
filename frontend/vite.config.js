import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    // Vite's dev server rejects requests whose Host header it doesn't
    // recognize by default; host.docker.internal is how a sibling
    // container (e.g. a Playwright container used to smoke-test this
    // app) reaches this one through Docker Desktop's gateway, alongside
    // the usual localhost/127.0.0.1 a host-machine browser uses.
    allowedHosts: ['localhost', '127.0.0.1', 'host.docker.internal'],
    // The frontend/src tree is a Windows host directory bind-mounted into
    // the Linux container. inotify file-change events do NOT propagate
    // across that boundary, so Vite's default watcher never sees edits
    // and HMR silently serves stale modules. Polling makes the watcher
    // detect changes by re-stat'ing files, which works over the mount.
    watch: { usePolling: true, interval: 300 },
  },
  // Vitest reads its config from this same file (`vite.config.js`) when
  // no separate vitest.config.js exists, per vitest's own recommended
  // "share one config" setup -- avoids maintaining plugin/alias config
  // twice. `test` is ignored by `vite build`/`vite dev`, read only by
  // the `vitest` CLI itself.
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    css: false,
    // Required for @testing-library/react's own automatic
    // afterEach(cleanup) to actually register -- without a global
    // `afterEach` present, rendered components from one test silently
    // leak into the next test's DOM within the same file (caught live:
    // AOIPanel.test.jsx's later tests found TWO "Select district"
    // buttons, one from an uncleaned earlier render). Every test file
    // still explicitly imports describe/it/expect/etc. from 'vitest'
    // rather than relying on this for those -- `globals` only matters
    // here for the cleanup hook testing-library itself registers.
    globals: true,
  },
})
