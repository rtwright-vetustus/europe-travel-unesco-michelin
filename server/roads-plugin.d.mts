import type { Plugin } from 'vite'

export type RoadsApiPluginOptions = {
  env?: Record<string, string | undefined>
}

export function roadsApiPlugin(options?: RoadsApiPluginOptions): Plugin
