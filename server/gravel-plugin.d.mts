import type { Plugin } from 'vite'

export type GravelApiPluginOptions = {
  env?: Record<string, string | undefined>
}

export function gravelApiPlugin(options?: GravelApiPluginOptions): Plugin
