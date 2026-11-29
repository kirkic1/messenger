import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/messenger/',
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
    __BUILD_SHA__: JSON.stringify(process.env.VITE_BUILD_SHA || process.env.GITHUB_SHA || '')
  },
  build: {
    outDir: 'docs',
    emptyOutDir: true,
    target: 'es2020'
  }
})