import type { Plugin } from 'vite'

export type ParksApiPluginOptions = {
  europeanaKey?: string
  env?: Record<string, string | undefined>
}

export function parksApiPlugin(options?: ParksApiPluginOptions): Plugin
