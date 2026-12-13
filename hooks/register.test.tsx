import type { CommandInfo, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

const PANE = {
  plugin: 'instalados',
  component: 'Pane',
  requestId: 'instalados',
  props: {
    title: 'Plugins e skills',
    isFocused: false,
    bodyColumns: 90,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const skill = (
  name: string,
  source: CommandInfo['source'],
  plugin?: string,
): CommandInfo => ({
  name,
  description: `Descrição de ${name}`,
  source,
  ...(plugin === undefined ? {} : { plugin }),
})

const COMMANDS: CommandInfo[] = [
  skill('brain', 'user'),
  skill('docx', 'user'),
  skill('so-deste-repo', 'user'),
  skill('clear', 'builtin'),
  skill('reflect', 'plugin', 'claude-reflect'),
  // Claude Code ships this one as a plugin of its own.
  skill('verbs', 'plugin', 'cc-plugin-verbs'),
  // A plugin with more rows than the fold threshold.
  ...Array.from({ length: 24 }, (_, i) =>
    skill(`marketing-skills:tatica-${String(i).padStart(2, '0')}`, 'plugin', 'marketing-skills'),
  ),
]

const entry = (name: string) => ({
  name,
  kind: 'dir' as const,
  size: 0,
  mtimeMs: 0,
  isLink: false,
})

// A slash command as the person types it at the prompt of a wide terminal.
const typed = (args = '') =>
  ({
    command: 'instalados',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 160 },
  }) as const

// Nothing sits beneath the plugin: each hook here stands for the engine.
const stage = (on: On, isPlaced = true) => {
  mock.env(on, { HOME: '/home/teste' })
  on('command.register', () => ({ value: { command: 'instalados' } }))
  on('ui.open', () => ({
    value: isPlaced ? { isPlaced: true } : { isPlaced: false, reason: 'sem painel' },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.list', () => ({ value: COMMANDS }))
  on('state.get', { plugin: 'engine', key: 'plugins' }, () => ({
    value: {
      value: [
        { name: 'marketing-skills', scope: 'user', state: 'enabled' },
        { name: 'claude-reflect', scope: 'user', state: 'failed' },
        { name: 'engineering', scope: 'synced', state: 'enabled' },
        { name: 'cc-plugin-verbs', scope: 'builtin', state: 'enabled' },
      ],
      version: 1,
    },
  }))
  // The project folder lists `brain` too, as in a session started in the home
  // folder, where `.claude` is `~/.claude`: it stays a personal skill.
  on('fs.list', (_, e) => ({
    value:
      e.path === '/home/teste/.claude/skills'
        ? [entry('brain'), entry('synced')]
        : // The engine may hand the working folder's path on resolved.
          e.path.endsWith('.claude/skills')
          ? [entry('brain'), entry('so-deste-repo')]
          : [],
  }))
  on('fs.read', (_, e) => {
    if (e.path.endsWith('/installed_plugins.json')) {
      return {
        value: JSON.stringify({
          version: 2,
          plugins: {
            'marketing-skills@marketingskills': [
              {
                scope: 'user',
                installPath: '/home/teste/cache/marketing',
                version: '1.2.0',
                lastUpdated: '2026-11-30T10:00:00.000Z',
              },
            ],
          },
        }),
      }
    }
    if (e.path === '/home/teste/cache/marketing/.claude-plugin/plugin.json') {
      return { value: JSON.stringify({ description: 'Táticas de marketing para SaaS' }) }
    }

    return { value: 'isto não é JSON' }
  })
}

test('the command reads what is installed and the pane groups it, on two surfaces', async ($, on) => {
  stage(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  const ran = await $.command.run(typed())

  expect(ran.text).toContain('3 plugins (2 ativos, 1 com erro)')
  expect(ran.text).toContain('28 skills e comandos')
  expect(ran.text).toContain('2 nativos')
  expect(ran.text).toContain('Painel aberto.')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })

    // The plugins tab is the first one: the installed plugin carries what the
    // install record and its manifest say.
    expect(await ui.find({ type: 'Text', text: /Instalados por você/ })).toBeDefined()
    expect(await ui.find({ type: 'Text', text: /Da conta claude\.ai/ })).toBeDefined()
    expect(
      (await ui.find({ type: 'Text', text: /v1\.2\.0/ }))?.text,
    ).toContain('24 itens · Táticas de marketing para SaaS')
    // Claude Code's own plugins start folded: their rows are not drawn.
    expect(await ui.find({ type: 'Button', key: 'plugins:cc-plugin-verbs' })).toBeUndefined()

    await ui.press({ key: 'plugins:marketing-skills' })
    expect(
      (await ui.find({ type: 'Text', text: /marketplace marketingskills/ }))?.text,
    ).toBe(
      'ativo · instalado por você · marketplace marketingskills · versão 1.2.0 · atualizado em 2026-11-30',
    )
    await ui.press({ key: 'plugins:marketing-skills' })
    await ui.unmount()
  }
})

test('skills are told apart by origin, a large group starts folded, the filter unfolds it', async ($, on) => {
  stage(on)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run(typed('skills'))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  // `brain` is in ~/.claude/skills; `docx` is a user skill that is not, so the account synced it.
  expect(await ui.find({ type: 'Text', text: /Suas skills/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'skills:brain' })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Da conta claude\.ai/ })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'skills:docx' })).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'skills:clear' })).toBeUndefined()

  // Twenty-four rows is past the threshold: the group shows its count and no rows.
  expect(await ui.find({ type: 'Text', text: /▸ Plugin marketing-skills/ })).toBeDefined()
  expect(
    await ui.find({ type: 'Button', key: 'skills:marketing-skills:tatica-03' }),
  ).toBeUndefined()

  await ui.press({ key: 'skills:brain' })
  expect((await ui.find({ type: 'Text', text: /Chamar:/ }))?.text).toBe(
    'Chamar: /brain · skill pessoal (~/.claude)',
  )

  await ui.input({ key: 'q', text: 'TÁTICA-03', kind: 'change' })
  expect((await ui.find({ type: 'Text', text: /resultado/ }))?.text).toBe(
    '1 resultado para “TÁTICA-03”',
  )
  expect(
    await ui.find({ type: 'Button', key: 'skills:marketing-skills:tatica-03' }),
  ).toBeDefined()
  expect(await ui.find({ type: 'Button', key: 'skills:brain' })).toBeUndefined()

  await ui.press({ key: 'clear' })
  // A command of one of Claude Code's own plugins is listed with the built-ins.
  expect(await ui.find({ type: 'Text', text: /Plugin cc-plugin-verbs/ })).toBeUndefined()
  await ui.press({ key: 'tab:builtin' })
  expect(await ui.find({ type: 'Button', key: 'builtin:clear' })).toBeDefined()
  await ui.press({ key: 'builtin:verbs' })
  expect((await ui.find({ type: 'Text', text: /Chamar:/ }))?.text).toBe(
    'Chamar: /verbs · nativo do Claude Code (cc-plugin-verbs)',
  )
  await ui.unmount()
})

test('where no surface places the pane, the command prints the lists', async ($, on) => {
  stage(on, false)
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: false })
  const ran = await $.command.run(typed())

  expect(ran.text).toContain('Instalados por você (2): claude-reflect, marketing-skills')
  expect(ran.text).toContain('Suas skills (1): brain')
  expect(ran.text).toContain('Do projeto (1): so-deste-repo')
  expect(ran.text).not.toContain('cc-plugin-verbs')
})

test('a value an earlier version stored is declined', async ($, on) => {
  // What the code before an edit wrote stays through the reload.
  on('state.get', () => ({ value: { value: [{ plugins: 'antigo' }], version: 1 } }))
  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe(
    'A lista ainda não foi lida nesta sessão.',
  )
  await ui.unmount()
})
