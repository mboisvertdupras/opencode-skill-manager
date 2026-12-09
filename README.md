# opencode-skill-manager

Lists every skill OpenCode loads, shows where each one comes from, and turns each one on or off, either for all projects
or for the current project. It also checks the skills you installed with the [skills CLI](https://github.com/vercel-labs/skills)
for updates about once a day and installs an update when you ask for it. It works in the TUI and in the OpenCode (Rune) app.

A skill that is off is no longer offered to the model in new sessions. The plugin turns a skill off by adding a policy
statement to an OpenCode config file:

```jsonc
{
  "policies": [
    { "action": "skill.use", "resource": "pdf", "effect": "deny" },
  ],
}
```

OpenCode removes a denied skill from its registry wherever the skill came from: your config's skills folders,
`~/.claude/skills`, `~/.agents/skills`, a project's `.opencode/skills`, a plugin, an MCP server, or the built-in ones.
Turning the skill back on removes the statement. The plugin never moves, renames or deletes skill files.

## Requirements

- OpenCode 2.4.5. The plugin depends on `@opencode/plugin` 2.4.5 and has not been tried with other versions.
- [Bun](https://bun.sh) or npm, to install the plugin's dependencies once. OpenCode does not install them for a plugin
  loaded from a local folder: without them the plugin fails to load with `Cannot find package 'jsonc-parser'`.
- `npx` on the `PATH` of the OpenCode server, for update checks. It comes with Node.js. Without it everything else
  works and the checks fail quietly.
- macOS for the OpenCode (Rune) app. The link below points into the app's macOS plugins folder.

## Install

Clone the repository and install its dependencies:

```bash
git clone https://github.com/mboisvertdupras/opencode-skill-manager
cd opencode-skill-manager
bun install    # or: npm install
pwd            # the absolute path to use below
```

Then add the clone's absolute path to the `plugins` list in your global `~/.config/opencode/opencode.json` (create the
file if you have none):

```jsonc
{
  "plugins": ["/path/to/opencode-skill-manager"],
}
```

The server loads the plugin when you save the file. A TUI that was already open may need reopening before the command
shows. Install the dependencies before you add the entry: if the plugin already failed to load for a missing package,
installing later does not fix it until you restart OpenCode (`opencode service restart` when you use its background
service).

OpenCode also accepts a Git spec in `plugins`, clones it and installs the dependencies itself. This loads the server
plugin and the TUI part, and pins the commit it cloned:

```jsonc
{
  "plugins": ["git+https://github.com/mboisvertdupras/opencode-skill-manager.git"],
}
```

The OpenCode (Rune) app needs the clone, because it loads the dialog from a folder you link into its plugins folder.
Run this in the clone, then quit and reopen the app. Link the `rune` folder, not the repository, because the app
compiles every `.js` file in a plugin's folder.

```bash
ln -s "$(pwd)/rune" ~/Library/Application\ Support/rune-opencode/plugins/skill-manager
```

The Rune entry calls the server plugin, so the `plugins` entry above is needed for it as well.

## Use

In the TUI, run `/skill-manager` or pick **Skill manager** in the command palette (`ctrl+p`). Each row shows the skill,
its description, where it comes from, `↑ update` when the skills CLI has an update for it, and whether it is on or off
globally and for this project. Type to filter the list by skill ID, description or source.

- `ctrl+g` turns the selected skill on or off globally.
- `ctrl+t` turns it on or off for this project.
- `ctrl+s` cycles the list through all skills, enabled, disabled and update available.
- `ctrl+r` opens the list of sources with the number of skills from each. Pick one to show only its skills, or
  **all sources** to show every skill again.
- `ctrl+u` updates the selected skill.
- `ctrl+a` updates every skill marked `↑ update`, after you confirm.
- `esc` closes the list.

The dialog's title names the filters that are on, and the filter field says when the skills were last checked for
updates. An update shows a toast when it starts and one with the result.

In the OpenCode (Rune) app, pick **Skill manager** in the command palette while a session or a new draft is open. The
dialog has a filter field, a **Show** menu (all, enabled, disabled, update available) and a **Source** menu with the
number of skills from each source. Each row shows the skill's source, an **Update** button when the skills CLI has an
update for it, and two switches, Global and Project. **Update all** appears next to the menus with the number of
skills that have an update, and asks before it starts. The project is the one the open session or draft works in.
After you update the plugin, quit and reopen the app to load the new dialog.

A skill counts as enabled when it is on both globally and for this project, which is when a session in this project
gets it. It counts as disabled when it is off in either.

## Source labels

Each skill gets one label, the most specific one that is known:

| Label | Skill |
| --- | --- |
| The lock's source, such as `mattpocock/skills` | A folder the skills CLI installed, listed in the global lock or in this project's `skills-lock.json` |
| `mcp: <server>` | A skill an MCP server provides |
| `plugin: <id>` | A folder inside a plugin loaded from a local path |
| `built-in or plugin` | A skill that exists only in memory and not from MCP: OpenCode's own (`opencode`, `report`) or one a plugin adds without a folder |
| The folder it loads from, such as `~/.agents/skills`, `~/.claude/skills`, `~/.config/opencode/skills` or `.opencode/skills` | Any other skill |
| `unknown` | A skill that is off and was not found on disk or as an MCP skill |

A skill that is off is gone from OpenCode's registry, so the plugin looks for it in the folders OpenCode loads skills
from, in OpenCode's order: the project's `.opencode/skills`, the global config's `skills`, `.agents/skills` and
`.claude/skills` from the project up to the filesystem root and in your home, then the folders that skills which are on
load from, which covers plugin folders. When it finds the skill, it shows the one-line `description` from its
frontmatter. An MCP skill that is off is labelled by the server its ID starts with.

## Files a toggle writes

- A global toggle writes the global config in `~/.config/opencode` (or `$XDG_CONFIG_HOME/opencode`, or
  `$OPENCODE_CONFIG_DIR`).
- A project toggle writes the config at the project's root, the repository root for a git project.

In either directory the plugin uses the first file that exists out of `opencode.json`, `opencode.jsonc`,
`.opencode/opencode.json` and `.opencode/opencode.jsonc`. If none exists, it creates `opencode.json`, which is the
same rule `opencode mcp add` uses. It deletes a file it created once it removes the last statement from it.

The plugin only adds and removes its own statements, one per skill ID. Comments, formatting and every other key stay as
they were, and turning a skill off and back on leaves the file byte for byte as it was. The one exception is a file
with an empty `"policies": []`: removing the last statement removes the key. Statements with wildcards,
such as `"resource": "experimental-*"`, are left alone and are not shown as switches.

## Update checks

The server plugin checks for updates in the background, about once a day per lock file, and never at the moment you
open the dialog. It checks the global lock (`~/.agents/.skill-lock.json`, or `$XDG_STATE_HOME/skills/.skill-lock.json`
when that variable is set, as the skills CLI does) and, for the project of each OpenCode location, that project's
`skills-lock.json` if it has one. It runs:

```bash
DISABLE_TELEMETRY=1 npx --yes skills@latest check -g   # in your home folder
DISABLE_TELEMETRY=1 npx --yes skills@latest check -p   # in the project folder
```

It finds `npx` on the server's `PATH`. The OpenCode app and the Rune app start the server with your login shell's
environment, and the TUI starts it with your terminal's. If `npx` is missing, a check fails quietly.

The result, the time of the check and the names of the skills that have an update, is saved in
`$XDG_CACHE_HOME/opencode-skill-manager/` (`~/.cache/opencode-skill-manager/`), one file per lock, so reloading the
plugin, opening several projects or restarting the server does not run the check again. A lock file next to each result
makes sure only one check of a lock runs at a time. When a check fails, because you are offline or the output is not
what the plugin expects, nothing changes: the last good result stays, no error is shown, and the plugin tries again an
hour later.

An update runs only when you ask for one, with the same command you would type:

```bash
npx --yes skills@latest update <name>... -g -y   # in your home folder, for a skill in the global lock
npx --yes skills@latest update <name>... -p -y   # in the project folder, for a skill in skills-lock.json
```

**Update all** passes every marked skill of a lock. After the update the plugin runs `check` for the same skills, so
the marks show what is still outdated. The toast or the Rune notification shows whether the update worked, the end of
the CLI's output when it did not, and the CLI's skills.sh security audit warning when it printed one. With `-y` the
CLI installs an update the audit flags, as it does when you run the command yourself without a terminal.

What the commands send, and to whom:

- `npx` downloads the latest skills CLI from the npm registry.
- `check` and `update` read each skill's source: the GitHub API and GitHub, or the host the skill was installed from.
- `check` runs with `DISABLE_TELEMETRY=1`, which turns off the CLI's usage telemetry and its skills.sh audit, so it sends
  nothing to skills.sh.
- `update` runs with your environment as it is, so the CLI sends its usage telemetry to skills.sh and asks the skills.sh
  audit service about the skills it updates, unless you set `DISABLE_TELEMETRY` or `DO_NOT_TRACK` yourself.

Which skills are covered: only the ones the skills CLI installed and still lists in a lock it can check, which are
skills from GitHub, GitLab, other Git hosts, well-known endpoints and downloads. These are not covered and never get a
mark: skills from plugins, MCP servers and OpenCode itself, Claude's synced skills (`~/.claude/skills/synced`), folders
in `~/.agents/skills` that are not in the lock, skills the CLI installed from a local path, and the `skills-lock.json`
of projects you have not opened in OpenCode since the server started.

The plugin reads the lines `↑ <name> has an update` from `check`'s output and treats a line starting with `✗` as a
failed check, because the CLI prints `✗ Failed to check skills from <source>` and still exits 0 when it cannot reach a
source. Since the plugin always runs `skills@latest`, a new CLI version that words these lines differently stops the
marks from appearing until the plugin is changed. The tests run the parser against sample output in the shape the CLI
prints.

## Limits

- A skill that is off shows a description only when its SKILL.md has a one-line `description`. A plugin skill that is
  off is found only when another skill in the same folder is on; otherwise it is labelled `unknown`, as is a built-in
  skill that is off. A skill from a plugin installed as a package is labelled with its folder.
- A skill that is off globally stays off in every project. OpenCode lets the earlier-loaded config win, so a project
  config cannot turn it back on.
- A project toggle lives in that checkout's config file. Other worktrees and clones see it once you commit the file.
- OpenCode reloads the registry a moment after the file changes. A session that is already running is told at its next
  step that the skill is no longer available.

## Development

```bash
bun test
bun run typecheck
```