# opencode-skill-manager

Lists every skill OpenCode loads and turns each one on or off, either for all projects or for the current project.
It works in the TUI and in the OpenCode (Rune) app.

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

## Install

Run `bun install` in the repository. Then add the plugin to the `plugins` list in your global
`~/.config/opencode/opencode.json`:

```jsonc
{
  "plugins": ["/path/to/opencode-skill-manager"],
}
```

The server loads the plugin when you save the file. A TUI that was already open may need reopening before the command
shows.

For the OpenCode (Rune) app, also link the `rune` folder into the app's plugins folder, then quit and reopen the app.
Link that folder, not the repository, because the app compiles every `.js` file in a plugin's folder.

```bash
ln -s /path/to/opencode-skill-manager/rune ~/Library/Application\ Support/rune-opencode/plugins/skill-manager
```

The Rune entry calls the server plugin, so the `plugins` entry above is needed for it as well.

## Use

In the TUI, run `/skill-manager` or pick **Skill manager** in the command palette (`ctrl+p`). Type to filter the list
by skill ID or description. Each row shows whether the skill is on or off globally and for this project.

- `ctrl+g` turns the selected skill on or off globally.
- `ctrl+t` turns it on or off for this project.
- `esc` closes the list.

In the OpenCode (Rune) app, pick **Skill manager** in the command palette while a session or a new draft is open. The
dialog has a filter field and two switches per skill, Global and Project. The project is the one the open session or
draft works in.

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

## Limits

- A skill that is off shows its ID only. OpenCode drops it from the registry, which is where its description comes from.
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