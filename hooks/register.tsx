import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type {
  CommandRow,
  Inventory,
  Origin,
  PluginRow,
  Tab,
  View,
} from '../types'

const PANE = 'instalados'
const TITLE = 'Plugins e skills'
// A description is kept whole up to this; the longest seen on a real install is ~1,400.
const DESC_MAX = 1600
// A group with more rows than this starts folded, so one large plugin does not bury the rest.
const FOLD_OVER = 20

// Change a tag when the value's fields change: it declines what an earlier
// version stored, which outlives a reload.
const inventory = atom({ plugin: 'instalados', key: 'inventory' } as const, null, {
  shape: 'inventory-1',
})
const START: View = { tab: 'plugins', query: '', open: null, folded: {} }
const view = atom({ plugin: 'instalados', key: 'view' } as const, START, {
  shape: 'view-1',
})

const TABS: { id: Tab; label: string; hotkey: string }[] = [
  { id: 'plugins', label: 'Plugins', hotkey: '1' },
  { id: 'skills', label: 'Skills', hotkey: '2' },
  { id: 'builtin', label: 'Nativos', hotkey: '3' },
]
const TAB_WORDS: { [word: string]: Tab } = {
  plugins: 'plugins',
  plugin: 'plugins',
  mods: 'plugins',
  skills: 'skills',
  skill: 'skills',
  comandos: 'skills',
  nativos: 'builtin',
  nativo: 'builtin',
  builtin: 'builtin',
}

const SCOPE_LABEL: { [scope: string]: string } = {
  user: 'instalado por você',
  project: 'instalado no projeto',
  local: 'instalado só nesta pasta',
  managed: 'definido pela organização',
  synced: 'sincronizado da conta claude.ai',
  session: 'carregado só nesta sessão',
  builtin: 'embutido no Claude Code',
}
const ORIGIN_LABEL: { [origin in Origin]: string } = {
  personal: 'skill pessoal (~/.claude)',
  project: 'skill do projeto (.claude)',
  account: 'sincronizada da conta claude.ai',
  plugin: 'plugin',
  mcp: 'conector (MCP)',
  builtin: 'nativo do Claude Code',
}

// --- small pure helpers -----------------------------------------------------

const tidy = (text: unknown): string =>
  typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : ''

const cut = (text: string, width: number): string => {
  if (width <= 0) return ''
  if (text.length <= width) return text

  return width === 1 ? '…' : `${text.slice(0, width - 1).trimEnd()}…`
}

/** Lowercase with accents dropped, so "relatorio" finds "Relatório". */
const plain = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

const record = (value: unknown): { [key: string]: unknown } | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as { [key: string]: unknown })
    : null

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined

const clock = (ms: number): string => {
  const at = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')

  return `${two(at.getHours())}:${two(at.getMinutes())}`
}

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`

// --- reading what is installed ----------------------------------------------

/** The names in a folder, `.md` dropped; null when it cannot be listed. */
const names = async ($: EngineInterface, dir: string): Promise<string[] | null> => {
  try {
    return (await $.fs.list(dir)).map(entry => entry.name.replace(/\.md$/i, ''))
  } catch {
    return null
  }
}

const json = async ($: EngineInterface, path: string): Promise<unknown> => {
  try {
    return JSON.parse(await $.fs.read(path))
  } catch {
    return null
  }
}

const homeOf = async ($: EngineInterface): Promise<string | undefined> => {
  const home = await $.env.get('HOME').catch(() => undefined)

  return home ?? (await $.env.get('USERPROFILE').catch(() => undefined))
}

type Installed = {
  marketplace?: string
  version?: string
  path?: string
  updated?: string
}

/** `installed_plugins.json` by plugin name: the file keys them `name@marketplace`. */
const installedOf = (raw: unknown): Map<string, Installed> => {
  const found = new Map<string, Installed>()
  const plugins = record(record(raw)?.plugins)
  if (!plugins) return found
  for (const [id, value] of Object.entries(plugins)) {
    const entry = record(Array.isArray(value) ? value[0] : value)
    if (!entry) continue
    const at = id.lastIndexOf('@')
    const name = at > 0 ? id.slice(0, at) : id
    found.set(name, {
      marketplace: at > 0 ? id.slice(at + 1) : undefined,
      version: text(entry.version),
      path: text(entry.installPath),
      updated: text(entry.lastUpdated)?.slice(0, 10),
    })
  }

  return found
}

const load = async ($: EngineInterface): Promise<Inventory> => {
  const [listed, held, home] = await Promise.all([
    $.command.list().catch(() => []),
    $.state.get({ plugin: 'engine', key: 'plugins' } as const).then(
      got => got.value ?? [],
      () => [],
    ),
    homeOf($),
  ])
  const base = home === undefined ? null : `${home}/.claude`
  const [mySkills, myCommands, hereSkills, hereCommands, installedRaw] =
    await Promise.all([
      base === null ? null : names($, `${base}/skills`),
      base === null ? null : names($, `${base}/commands`),
      names($, '.claude/skills'),
      names($, '.claude/commands'),
      base === null ? null : json($, `${base}/plugins/installed_plugins.json`),
    ])
  const mine = mySkills === null ? null : new Set([...mySkills, ...(myCommands ?? [])])
  const here = new Set([...(hereSkills ?? []), ...(hereCommands ?? [])])

  const originOf = (name: string): Origin => {
    const colon = name.lastIndexOf(':')
    // A skill of a nested project folder is listed as `<folder path>:<name>`.
    if (colon > 0 && name.slice(0, colon).includes('/')) return 'project'
    // Personal is asked first: in a session started in the home folder the
    // project's `.claude` is `~/.claude` itself, and those skills are personal.
    if (mine?.has(name) === true) return 'personal'
    if (here.has(name)) return 'project'
    // Without a listing of ~/.claude/skills nothing tells a personal skill from
    // one the account synced, so none is called synced.
    if (mine === null) return 'personal'

    return 'account'
  }

  // Claude Code ships some of its own commands as plugins (`/diff`): those
  // count as built in, not as something the person installed.
  const shipped = new Set(
    held.filter(one => one.scope === 'builtin').map(one => one.name),
  )
  const commands: CommandRow[] = listed.map(one => {
    const colon = one.name.indexOf(':')
    const plugin =
      one.source === 'plugin'
        ? (one.plugin ?? (colon > 0 ? one.name.slice(0, colon) : undefined))
        : undefined
    const origin: Origin =
      one.source === 'builtin' || (plugin !== undefined && shipped.has(plugin))
        ? 'builtin'
        : one.source === 'mcp'
          ? 'mcp'
          : one.source === 'plugin'
            ? 'plugin'
            : originOf(one.name)

    return {
      name: one.name,
      description: cut(tidy(one.description), DESC_MAX),
      origin,
      ...(plugin === undefined ? {} : { plugin }),
    }
  })

  const installed = installedOf(installedRaw)
  const seen = new Set<string>()
  const plugins: PluginRow[] = await Promise.all(
    held
      .filter(one => (seen.has(one.name) ? false : (seen.add(one.name), true)))
      .map(async one => {
        const known = installed.get(one.name)
        const manifest =
          known?.path === undefined
            ? null
            : record(await json($, `${known.path}/.claude-plugin/plugin.json`))
        const description = cut(tidy(manifest?.description), DESC_MAX)
        const version = known?.version ?? text(manifest?.version)

        return {
          name: one.name,
          scope: one.scope,
          state: one.state,
          ...(known?.marketplace === undefined ? {} : { marketplace: known.marketplace }),
          ...(version === undefined ? {} : { version }),
          ...(description === '' ? {} : { description }),
          ...(known?.path === undefined ? {} : { path: known.path }),
          ...(known?.updated === undefined ? {} : { updated: known.updated }),
        }
      }),
  )

  return { loadedAt: Date.now(), plugins, commands }
}

// --- shaping it for the pane -------------------------------------------------

type Row = {
  id: string
  name: string
  description: string
  plugin?: PluginRow
  command?: CommandRow
}
type Group = { id: string; title: string; rows: Row[]; startsFolded?: boolean }

const byName = (a: { name: string }, b: { name: string }): number =>
  a.name.localeCompare(b.name)

const isOwn = (one: PluginRow): boolean =>
  one.scope !== 'builtin' && one.scope !== 'synced' && one.scope !== 'session'

const pluginGroups = (data: Inventory): Group[] => {
  const row = (one: PluginRow): Row => ({
    id: `plugins:${one.name}`,
    name: one.name,
    description: one.description ?? '',
    plugin: one,
  })
  const of = (keep: (one: PluginRow) => boolean): Row[] =>
    data.plugins.filter(keep).sort(byName).map(row)

  return [
    { id: 'p:own', title: 'Instalados por você', rows: of(isOwn) },
    { id: 'p:synced', title: 'Da conta claude.ai', rows: of(one => one.scope === 'synced') },
    { id: 'p:session', title: 'Só nesta sessão', rows: of(one => one.scope === 'session') },
    {
      id: 'p:builtin',
      title: 'Embutidos no Claude Code',
      rows: of(one => one.scope === 'builtin'),
      startsFolded: true,
    },
  ]
}

const commandRow = (tab: Tab, one: CommandRow): Row => ({
  id: `${tab}:${one.name}`,
  name: one.name,
  description: one.description,
  command: one,
})

const skillGroups = (data: Inventory): Group[] => {
  const rows = (keep: (one: CommandRow) => boolean): Row[] =>
    data.commands
      .filter(keep)
      .sort(byName)
      .map(one => commandRow('skills', one))
  const owners = [
    ...new Set(
      data.commands
        .filter(one => one.origin === 'plugin')
        .map(one => one.plugin ?? '(sem nome)'),
    ),
  ].sort()

  return [
    { id: 's:personal', title: 'Suas skills', rows: rows(one => one.origin === 'personal') },
    { id: 's:project', title: 'Do projeto', rows: rows(one => one.origin === 'project') },
    { id: 's:account', title: 'Da conta claude.ai', rows: rows(one => one.origin === 'account') },
    ...owners.map(owner => ({
      id: `s:plugin:${owner}`,
      title: `Plugin ${owner}`,
      rows: rows(
        one => one.origin === 'plugin' && (one.plugin ?? '(sem nome)') === owner,
      ),
    })),
    { id: 's:mcp', title: 'Conectores (MCP)', rows: rows(one => one.origin === 'mcp') },
  ]
}

const builtinGroups = (data: Inventory): Group[] => [
  {
    id: 'b:all',
    title: 'Comandos e skills nativos',
    rows: data.commands
      .filter(one => one.origin === 'builtin')
      .sort(byName)
      .map(one => commandRow('builtin', one)),
  },
]

const groupsOf = (data: Inventory, tab: Tab): Group[] =>
  (tab === 'plugins'
    ? pluginGroups(data)
    : tab === 'skills'
      ? skillGroups(data)
      : builtinGroups(data)
  ).filter(group => group.rows.length > 0)

const matches = (row: Row, words: string[]): boolean => {
  if (words.length === 0) return true
  const hay = plain(
    `${row.name} ${row.description} ${row.command?.plugin ?? ''} ${row.plugin?.marketplace ?? ''}`,
  )

  return words.every(word => hay.includes(word))
}

const counts = (data: Inventory) => {
  const shown = data.plugins.filter(one => one.scope !== 'builtin')

  return {
    plugins: shown.length,
    enabled: shown.filter(one => one.state === 'enabled').length,
    failed: shown.filter(one => one.state === 'failed').length,
    skills: data.commands.filter(one => one.origin !== 'builtin').length,
    builtin: data.commands.filter(one => one.origin === 'builtin').length,
  }
}

const summaryOf = (data: Inventory): string => {
  const n = counts(data)
  const state =
    n.failed > 0 ? `${n.enabled} ativos, ${n.failed} com erro` : `${n.enabled} ativos`

  return `${plural(n.plugins, 'plugin', 'plugins')} (${state}) · ${plural(n.skills, 'skill ou comando', 'skills e comandos')} · ${plural(n.builtin, 'nativo', 'nativos')}.`
}

/** What the command prints where no surface places the pane. */
const listingOf = (data: Inventory): string =>
  (['plugins', 'skills'] as const)
    .flatMap(tab =>
      groupsOf(data, tab)
        .filter(group => group.id !== 'p:builtin')
        .map(
          group =>
            `${group.title} (${group.rows.length}): ${group.rows.map(row => row.name).join(', ')}`,
        ),
    )
    .join('\n')

// --- the mod ------------------------------------------------------------------

const refresh = async ($: EngineInterface): Promise<Inventory> => {
  const fresh = await load($)
  await update($, inventory, () => fresh)

  return fresh
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'instalados',
      description: 'Abre o painel de plugins, skills e comandos instalados',
      argumentHint: '[plugins|skills|nativos] [filtro]',
      aliases: ['installed'],
    })

    return next(e)
  })

  on('command.run', { command: 'instalados' }, async ($, e) => {
    const data = await refresh($)
    // A run another mod raises may leave the arguments out.
    const typed = (e.args ?? '').trim()
    if (typed !== '') {
      const [first = '', ...rest] = typed.split(/\s+/)
      const tab = TAB_WORDS[plain(first)]
      const query = (tab === undefined ? [first, ...rest] : rest).join(' ')
      await update($, view, held => ({
        ...held,
        tab: tab ?? held.tab,
        query,
        open: null,
      }))
    }
    const { isPlaced } = await $.ui.open({ id: PANE, title: TITLE, focus: true })

    return {
      text: isPlaced
        ? `${summaryOf(data)} Painel aberto.`
        : `${summaryOf(data)}\n${listingOf(data)}`,
    }
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const data = await read($, inventory)
    const held = await read($, view)
    const columns = Math.max(24, e.props.bodyColumns)

    const reload = (
      <Button
        key="reload"
        plain
        hotkey="r"
        onPress={async () => {
          await refresh($)
          $.ui.toast('Lista de plugins e skills atualizada')
        }}
      >
        atualizar
      </Button>
    )

    if (data === null) {
      return (
        <Box flexDirection="column" rowGap={1}>
          <Text dimColor>A lista ainda não foi lida nesta sessão.</Text>
          {reload}
        </Box>
      )
    }

    const n = counts(data)
    if (e.props.placement === 'widget') {
      return (
        <Text>
          {n.plugins} plugins · {n.skills} skills
        </Text>
      )
    }

    const words = plain(held.query).split(/\s+/).filter(Boolean)
    const isFiltering = words.length > 0
    const all = groupsOf(data, held.tab)
    const groups = all
      .map(group => ({ ...group, rows: group.rows.filter(row => matches(row, words)) }))
      .filter(group => group.rows.length > 0)
    const total = groups.reduce((sum, group) => sum + group.rows.length, 0)
    const tabCount: { [tab in Tab]: number } = {
      plugins: n.plugins,
      skills: n.skills,
      builtin: n.builtin,
    }
    const owned = new Map<string, CommandRow[]>()
    for (const one of data.commands) {
      if (one.plugin === undefined || one.origin !== 'plugin') continue
      owned.set(one.plugin, [...(owned.get(one.plugin) ?? []), one])
    }

    // Rows sit two cells in, under their group's title.
    const inner = columns - 2
    const longest = groups.reduce(
      (most, group) => group.rows.reduce((m, row) => Math.max(m, row.name.length), most),
      0,
    )
    const nameWidth = Math.max(
      8,
      Math.min(longest, 36, Math.floor(inner * (inner < 60 ? 0.5 : 0.36))),
    )

    const isFolded = (group: Group): boolean =>
      !isFiltering &&
      (held.folded[group.id] ??
        (group.startsFolded === true ||
          (all.length > 1 && group.rows.length > FOLD_OVER)))

    const toggle = (id: string) =>
      update($, view, v => ({ ...v, open: v.open === id ? null : id }))

    const details = (row: Row) => {
      const plugin = row.plugin
      const command = row.command
      const brings = plugin === undefined ? [] : (owned.get(plugin.name) ?? [])
      const where =
        plugin === undefined
          ? ''
          : [
              plugin.state === 'enabled'
                ? 'ativo'
                : plugin.state === 'failed'
                  ? 'ativado, mas falhou ao carregar'
                  : 'desativado',
              SCOPE_LABEL[plugin.scope] ?? plugin.scope,
              plugin.marketplace === undefined ? '' : `marketplace ${plugin.marketplace}`,
              plugin.version === undefined ? '' : `versão ${plugin.version}`,
              plugin.updated === undefined ? '' : `atualizado em ${plugin.updated}`,
            ]
              .filter(Boolean)
              .join(' · ')

      return (
        <Box flexDirection="column" paddingLeft={2} marginBottom={1}>
          <Text>{row.description === '' ? 'Sem descrição.' : row.description}</Text>
          {plugin !== undefined && <Text dimColor>{where}</Text>}
          {plugin !== undefined && brings.length > 0 && (
            <Text dimColor>
              Traz {plural(brings.length, 'skill ou comando', 'skills e comandos')}:{' '}
              {brings
                .slice(0, 8)
                .map(one => one.name.replace(`${plugin.name}:`, ''))
                .join(', ')}
              {brings.length > 8 ? ` e mais ${brings.length - 8}` : ''}
            </Text>
          )}
          {plugin?.path !== undefined && (
            <Text dimColor wrap="truncate-middle">
              {plugin.path}
            </Text>
          )}
          {command !== undefined && (
            <Text dimColor>
              Chamar: /{command.name} ·{' '}
              {command.origin === 'plugin'
                ? `plugin ${command.plugin ?? '(sem nome)'}`
                : command.plugin === undefined
                  ? ORIGIN_LABEL[command.origin]
                  : `${ORIGIN_LABEL[command.origin]} (${command.plugin})`}
            </Text>
          )}
        </Box>
      )
    }

    const line = (row: Row) => {
      const plugin = row.plugin
      const isOpen = held.open === row.id
      const brings = plugin === undefined ? 0 : (owned.get(plugin.name)?.length ?? 0)
      const facts =
        plugin === undefined
          ? ''
          : [
              plugin.version === undefined ? '' : `v${plugin.version}`,
              brings > 0 ? plural(brings, 'item', 'itens') : '',
            ]
              .filter(Boolean)
              .join(' · ')
      // A plugin's row spends two cells on its status mark.
      const mark = plugin === undefined ? 0 : 2
      const name = cut(row.name, nameWidth).padEnd(nameWidth)
      const rest = [facts, row.description].filter(Boolean).join(' · ')
      const room = inner - mark - nameWidth - 2

      return (
        <Box flexDirection="column">
          <Button key={row.id} plain onPress={() => toggle(row.id)}>
            {plugin !== undefined && (
              <Text
                color={
                  plugin.state === 'enabled'
                    ? 'success'
                    : plugin.state === 'failed'
                      ? 'error'
                      : 'inactive'
                }
              >
                {plugin.state === 'enabled' ? '● ' : plugin.state === 'failed' ? '✖ ' : '○ '}
              </Text>
            )}
            <Text bold={isOpen}>{name}</Text>
            {room >= 10 && !isOpen && <Text dimColor>{`  ${cut(rest, room)}`}</Text>}
          </Button>
          {isOpen && details(row)}
        </Box>
      )
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          {TABS.map(tab => {
            const isOn = tab.id === held.tab

            return (
              <Button
                key={`tab:${tab.id}`}
                plain
                hotkey={tab.hotkey}
                onPress={() =>
                  update($, view, v => ({ ...v, tab: tab.id, open: null }))
                }
              >
                <Text bold={isOn} underline={isOn} dimColor={!isOn}>
                  {tab.label}
                </Text>
                <Text dimColor>{` ${tabCount[tab.id]}`}</Text>
              </Button>
            )
          })}
        </Box>
        <Input
          key="q"
          placeholder="filtrar por nome ou descrição"
          value={held.query}
          onInput={value => {
            void update($, view, v => ({ ...v, query: value, open: null }))
          }}
          onSubmit={value => {
            void update($, view, v => ({ ...v, query: value, open: null }))
          }}
        />
        <Box flexDirection="row" columnGap={2} flexWrap="wrap">
          <Text dimColor>
            {isFiltering
              ? `${plural(total, 'resultado', 'resultados')} para “${held.query.trim()}”`
              : `lido às ${clock(data.loadedAt)}`}
          </Text>
          <Button
            key="find"
            plain
            hotkey="/"
            onPress={() => $.ui.focus({ requestId: PANE, key: 'q' })}
          >
            filtrar
          </Button>
          {isFiltering && (
            <Button
              key="clear"
              plain
              hotkey="x"
              onPress={() => update($, view, v => ({ ...v, query: '', open: null }))}
            >
              limpar
            </Button>
          )}
          {reload}
        </Box>
        <Box flexDirection="column" overflowY="scroll" marginTop={1}>
          {groups.length === 0 && (
            <Text dimColor>
              {isFiltering
                ? 'Nada com esse filtro nesta aba.'
                : 'Nada instalado nesta categoria.'}
            </Text>
          )}
          {groups.map(group => {
            const folded = isFolded(group)

            return (
              <Box flexDirection="column" marginBottom={1}>
                <Button
                  key={`group:${group.id}`}
                  plain
                  onPress={() =>
                    update($, view, v => ({
                      ...v,
                      folded: { ...v.folded, [group.id]: !folded },
                    }))
                  }
                >
                  <Text bold>{`${folded ? '▸' : '▾'} ${group.title}`}</Text>
                  <Text dimColor>{` · ${group.rows.length}`}</Text>
                </Button>
                {!folded && (
                  <Box flexDirection="column" paddingLeft={2}>
                    {group.rows.map(line)}
                  </Box>
                )}
              </Box>
            )
          })}
        </Box>
      </Box>
    )
  })
}
