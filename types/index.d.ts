export type Tab = 'plugins' | 'skills' | 'builtin'

export type PluginRow = {
  name: string
  /** As the engine says it: user, project, local, managed, synced, builtin, session. */
  scope: string
  state: 'enabled' | 'disabled' | 'failed'
  marketplace?: string
  version?: string
  description?: string
  path?: string
  updated?: string
}

/** Where a slash command or skill comes from, as the pane groups it. */
export type Origin = 'personal' | 'project' | 'account' | 'plugin' | 'mcp' | 'builtin'

export type CommandRow = {
  name: string
  description: string
  origin: Origin
  plugin?: string
}

export type Inventory = {
  loadedAt: number
  plugins: PluginRow[]
  commands: CommandRow[]
}

export type View = {
  tab: Tab
  query: string
  /** The one row drawn with its details, as `<tab>:<name>`. */
  open: string | null
  /** Groups the person folded or unfolded, by group id; absent means the default. */
  folded: { [group: string]: boolean }
}

declare module 'claude-code' {
  interface PluginState {
    instalados: {
      inventory: Shaped<Inventory | null>
      view: Shaped<View>
    }
  }
}
