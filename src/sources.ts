import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { basename, dirname, join, relative, sep } from "node:path"
import type { Scope } from "./rpc"

/** A skill folder the skills CLI installed, with the lock entry that names it. */
export type Locked = { scope: Scope; name: string; source: string }

/** What a source label is worked out from. */
export type Origins = {
  /** Lock entries by the real path of the skill folder they installed. */
  locked: ReadonlyMap<string, Locked>
  /** Loaded plugins by the real path of their folder. */
  plugins: readonly { id: string; directory: string }[]
  /** MCP server names. */
  servers: readonly string[]
  /** OpenCode's skill folders, highest precedence first. */
  roots: readonly string[]
  home: string
  project: string
}

export type Label = { source: string; locked?: Locked }

const IGNORED = new Set(["node_modules", "venv", "__pycache__"])
const MAX_DEPTH = 6

function real(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

/** The skill folders a skills CLI lock file lists, keyed by real path. A missing or unreadable lock lists none. */
export function lockedFolders(scope: Scope, lockFile: string, skillsDirectory: string) {
  const folders = new Map<string, Locked>()
  let skills: unknown
  try {
    skills = JSON.parse(readFileSync(lockFile, "utf8")).skills
  } catch {
    return folders
  }
  if (typeof skills !== "object" || skills === null) return folders
  for (const [name, entry] of Object.entries(skills)) {
    const source = (entry as { source?: unknown } | null)?.source
    const folder = real(join(skillsDirectory, name))
    if (typeof source === "string" && folder) folders.set(folder, { scope, name, source })
  }
  return folders
}

/** The folders OpenCode discovers skills in, highest precedence first, for a session in `directory`. */
export function skillRoots(directory: string, home: string, globalConfig: string) {
  const ancestors = [directory]
  while (dirname(ancestors.at(-1)!) !== ancestors.at(-1)) ancestors.push(dirname(ancestors.at(-1)!))
  const roots = [
    ...ancestors.flatMap((folder) => [join(folder, ".opencode", "skills"), join(folder, ".opencode", "skill")]),
    join(globalConfig, "skills"),
    join(globalConfig, "skill"),
    ...ancestors.map((folder) => join(folder, ".agents", "skills")),
    join(home, ".agents", "skills"),
    ...ancestors.map((folder) => join(folder, ".claude", "skills")),
    join(home, ".claude", "skills"),
  ]
  return [...new Set(roots)]
}

// The skill files under `root`, found the way OpenCode's skill scan finds them: a folder holding SKILL.md is one
// skill, Markdown files directly in the root are skills too, and the search stops six folders down.
function scan(root: string) {
  const files: string[] = []
  const queue = [{ directory: root, depth: 0 }]
  for (const { directory, depth } of queue) {
    let names: string[]
    try {
      names = readdirSync(directory).filter((name) => !name.startsWith(".") && !IGNORED.has(name))
    } catch {
      continue
    }
    const entries = names.map((name) => {
      const stat = statSync(join(directory, name), { throwIfNoEntry: false })
      return { name, path: join(directory, name), file: stat?.isFile(), folder: stat?.isDirectory() }
    })
    const skill = entries.find((entry) => entry.file && entry.name === "SKILL.md")
    if (skill) {
      files.push(skill.path)
      continue
    }
    if (depth === 0) files.push(...entries.filter((entry) => entry.file && entry.name.endsWith(".md")).map((entry) => entry.path))
    if (depth < MAX_DEPTH)
      queue.push(...entries.filter((entry) => entry.folder).map((entry) => ({ directory: entry.path, depth: depth + 1 })))
  }
  return files
}

const idOf = (root: string, file: string) =>
  dirname(file) === root && basename(file) !== "SKILL.md" ? basename(file, ".md") : basename(dirname(file))

/** The skill file for each of `ids` in the first of `roots` that has one. */
export function findOnDisk(ids: ReadonlySet<string>, roots: readonly string[]) {
  const found = new Map<string, string>()
  for (const root of roots) {
    if (found.size === ids.size) break
    for (const file of scan(root)) {
      const id = idOf(root, file)
      if (ids.has(id) && !found.has(id)) found.set(id, file)
    }
  }
  return found
}

/** The one-line `description` in a skill file's frontmatter. */
export function descriptionOf(file: string) {
  let text: string
  try {
    text = readFileSync(file, "utf8")
  } catch {
    return undefined
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  const value = frontmatter && /^description:[ \t]*(.*?)\s*$/m.exec(frontmatter)?.[1]
  if (!value || /^[>|]/.test(value)) return undefined
  return value.replace(/^(["'])(.*)\1$/, "$2")
}

// The ID prefix OpenCode gives an MCP server's skills: its name with path separators escaped.
const serverPrefix = (server: string) => server.replace(/[/\\]/g, encodeURIComponent)

const within = (folder: string, path: string) => path === folder || path.startsWith(folder + sep)

// Project-relative inside the project, unless the project is the home folder or above it.
function shorten(folder: string, origins: Origins) {
  if (within(origins.project, folder) && !within(origins.project, origins.home))
    return relative(origins.project, folder) || "."
  if (within(origins.home, folder)) return join("~", relative(origins.home, folder))
  return folder
}

/** Where the skill `id` loaded from `path` comes from. `path` is undefined for a skill that was not found. */
export function label(id: string, path: string | undefined, origins: Origins): Label {
  if (path === undefined || path.startsWith("skill://")) {
    const colon = id.indexOf(":")
    const server = colon > 0 ? origins.servers.find((name) => serverPrefix(name) === id.slice(0, colon)) : undefined
    if (server !== undefined) return { source: `mcp: ${server}` }
    return { source: path === undefined ? "unknown" : "built-in or plugin" }
  }
  const folder = basename(path) === "SKILL.md" ? dirname(path) : path
  const resolved = real(folder) ?? folder
  const locked = origins.locked.get(resolved)
  if (locked) return { source: locked.source, locked }
  const plugin = origins.plugins.find((item) => within(item.directory, resolved))
  if (plugin) return { source: `plugin: ${plugin.id}` }
  const root = origins.roots.find((item) => within(item, folder) && item !== folder) ?? dirname(folder)
  return { source: shorten(root, origins) }
}