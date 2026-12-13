# instalados

A Claude Code mod: `/instalados` opens a pane beside the chat that lists what is
installed, in three tabs, instead of the long flat lists of `/plugin` and `/skills`.

- **Plugins**: installed by you, synced from the claude.ai account, loaded only in
  this session, and Claude Code's own (folded). Each row shows whether it is on,
  its version, how many skills and commands it brings and its description.
- **Skills**: your personal skills (`~/.claude/skills`), the project's (`.claude/skills`),
  the ones the account synced, then one group per plugin, then connector (MCP) prompts.
- **Nativos**: Claude Code's built-in commands and skills.

Open a row (Enter or a click) for the full description, how to call it and where it
comes from. Type in the filter to search names and descriptions across the tab;
accents and case are ignored. A group with more than 20 rows starts folded.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install instalados --marketplace fabiofeti/claude-code-installed
```

Answer `y` to add the marketplace, then pick a scope (user is the first one).

From a shell:

```
claude plugin install instalados --marketplace fabiofeti/claude-code-installed
```

In the desktop app, where `/plugin` does not run: click + next to the prompt box,
then Plugins, Add marketplace with `fabiofeti/claude-code-installed`, then Add plugin.

The mod is named `instalados` ("installed" in Portuguese), and so is its command.

## Use

```
/instalados                  open the pane where you left it
/instalados skills pdf       open on the Skills tab, filtered by "pdf"
/instalados plugins          open on the Plugins tab, filter cleared
```

Keys while the pane has the keyboard: `1` `2` `3` switch tabs, `/` goes to the
filter, `x` clears it, `r` reads the lists again, arrows and Tab walk the rows,
Enter opens one, Esc returns to the prompt. `/installed` is an alias.

Where no surface draws panes (`claude -p`), the command prints the lists as text.

## What it reads

Nothing leaves the machine and nothing is changed: the engine's own list of slash
commands and plugins, `~/.claude/plugins/installed_plugins.json` and each plugin's
`plugin.json` (version, marketplace, description), and the names in
`~/.claude/skills`, `~/.claude/commands` and the project's `.claude` folder, which
tell a personal skill from one the account synced.

The interface text is in Portuguese.

## Tests

`claude plugin test <this folder>`
