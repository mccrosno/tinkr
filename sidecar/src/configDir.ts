// Tinkr's config folder, as the sidecar finds it. A `send` names the plugins folder, which
// is inside it; without one it is worked out the way the app does.

import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const configDir = (pluginsDir?: string) =>
  pluginsDir ? dirname(pluginsDir) : process.env.TINKR_CONFIG_DIR || join(homedir(), '.config', 'tinkr')

export const memoryDir = (config: string) => join(config, 'memory')
