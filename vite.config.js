import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'

// The update check compares the sha baked into the bundle with /latest, so a
// manual build must carry a real sha too. Without it the client falls back to
// comparing dates, and every build looked older than the release that was
// published moments after it — the "update available" banner never went away.
function buildSha() {
  const fromEnv = process.env.VITE_BUILD_SHA || process.env.GITHUB_SHA
  if (fromEnv) return fromEnv
  try {
    return execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

export default defineConfig({
  plugins: [react()],
  base: '/messenger/',
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __BUILD_SHA__: JSON.stringify(buildSha())
  },
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    target: 'es2020'
  }
})
