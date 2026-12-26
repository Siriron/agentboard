import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'

let buildId = 'dev'
try { buildId = execSync('git rev-parse --short HEAD').toString().trim() } catch { /* not a git checkout */ }

// Lists the 3D robot's chunks in index.html so public/theme-init.js can fetch them alongside the app bundle on the pages
// that show the robot, instead of one after another once the app has started.
const robotChunks = () => ({
  name: 'robot-chunks',
  transformIndexHtml: {
    order: 'post',
    handler(html, { bundle }) {
      const files = Object.values(bundle || {}).filter(c => c.type === 'chunk' && /^(Mascot3D|scene)$/.test(c.name)).map(c => `/${c.fileName}`)
      return files.length ? [{ tag: 'meta', attrs: { name: 'robot-chunks', content: files.join(',') }, injectTo: 'head-prepend' }] : []
    },
  },
})

export default defineConfig({
  test: { exclude: ['e2e/**', 'node_modules/**'] },
  plugins: [react(), robotChunks()],
  define: { __BUILD_ID__: JSON.stringify(process.env.VERCEL_GIT_COMMIT_SHA ? process.env.VERCEL_GIT_COMMIT_SHA.slice(0, 7) : buildId) },
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          web3: ['viem'],
        },
      },
    },
  },
  optimizeDeps: {
    include: ['react', 'react-dom', 'framer-motion', 'viem', 'lucide-react'],
  },
})
