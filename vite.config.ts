import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { michelinApiPlugin } from './server/michelin-plugin.mjs'
import { parksApiPlugin } from './server/parks-plugin.mjs'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiKey = env.ANAKIN_API_KEY || process.env.ANAKIN_API_KEY || ''
  const europeanaKey = env.EUROPEANA_API_KEY || process.env.EUROPEANA_API_KEY || ''
  return {
    plugins: [react(), michelinApiPlugin(apiKey), parksApiPlugin({ europeanaKey })],
  }
})
