import type { Plugin } from 'vite'

export type PersonalApiPluginOptions = {
  env?: Record<string, string | undefined>
}

export function personalApiPlugin(options?: PersonalApiPluginOptions): Plugin
