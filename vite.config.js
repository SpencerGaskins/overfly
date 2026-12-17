import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const TILE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '.local', 'tiles')

// Dev only (apply: 'serve'): serves the local tile folder built by lambda/poi-facts/build-tiles.mjs
// at /__local_tiles/. Tile files under v1/ are stored gzipped, so they get Content-Encoding: gzip,
// the same headers S3 will send. Nothing here runs in `vite build`.
function localTiles() {
  return {
    name: 'local-tiles',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__local_tiles', (req, res) => {
        const rel = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '')
        const full = path.resolve(TILE_ROOT, rel)
        if (path.relative(TILE_ROOT, full).startsWith('..') || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
          res.statusCode = 404
          res.end('not found')
          return
        }
        res.setHeader('Content-Type', 'application/json')
        res.setHeader('Cache-Control', 'no-store')
        if (rel.startsWith('v1/')) res.setHeader('Content-Encoding', 'gzip')
        res.end(fs.readFileSync(full))
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), localTiles()],
})
