import type { Plugin } from 'vite'

export type MichelinApiPluginOptions = {
  apiKey?: string
  env?: Record<string, string | undefined>
}

export function michelinApiPlugin(optionsOrKey?: string | MichelinApiPluginOptions): Plugin
