import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { descriptionOf, findOnDisk, label, lockedFolders, skillRoots, type Origins } from "./sources"

function skill(file: string, description = "Does a thing") {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `---\nname: x\ndescription: "${description}"\n---\nBody\n`)
  return file
}

// A home with a global lock, a project inside it, and a plugin folder.
function setup() {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "skill-manager-home-")))
  const project = join(home, "work", "app")
  const config = join(home, ".config", "opencode")
  const plugin = join(home, "plugins", "kit")
  skill(join(home, ".agents", "skills", "locked", "SKILL.md"))
  skill(join(home, ".agents", "skills", "loose", "SKILL.md"))
  mkdirSync(join(home, ".claude", "skills"), { recursive: true })
  symlinkSync(join(home, ".agents", "skills", "locked"), join(home, ".claude", "skills", "locked"))
  writeFileSync(
    join(home, ".agents", ".skill-lock.json"),
    JSON.stringify({ version: 3, skills: { locked: { source: "owner/repo", sourceType: "github" } } }),
  )
  const roots = skillRoots(project, home, config)
  const origins: Origins = {
    locked: lockedFolders("global", join(home, ".agents", ".skill-lock.json"), join(home, ".agents", "skills")),
    plugins: [{ id: "kit", directory: plugin }],
    servers: ["docs", "uber/gateway"],
    roots,
    home,
    project,
  }
  return { home, project, config, plugin, roots, origins }
}

describe("label", () => {
  test("a folder the skills CLI installed takes the lock's source, also through a symlink", () => {
    const { home, origins } = setup()
    const expected = { source: "owner/repo", locked: { scope: "global" as const, name: "locked", source: "owner/repo" } }
    expect(label("locked", join(home, ".agents", "skills", "locked", "SKILL.md"), origins)).toEqual(expected)
    expect(label("locked", join(home, ".claude", "skills", "locked", "SKILL.md"), origins)).toEqual(expected)
  })

  test("an MCP skill is named after its server, enabled or not", () => {
    const { origins } = setup()
    expect(label("docs:guide", "skill://docs:guide/SKILL.md", origins)).toEqual({ source: "mcp: docs" })
    expect(label("docs:guide", undefined, origins)).toEqual({ source: "mcp: docs" })
    expect(label("uber%2Fgateway:x", undefined, origins)).toEqual({ source: "mcp: uber/gateway" })
  })

  test("a skill held only in memory is built in or from a plugin", () => {
    expect(label("opencode", "skill://opencode/SKILL.md", setup().origins)).toEqual({ source: "built-in or plugin" })
  })

  test("a folder inside a plugin is the plugin's", () => {
    const { plugin, origins } = setup()
    const file = skill(join(plugin, "skills", "tool", "SKILL.md"))
    expect(label("tool", file, origins)).toEqual({ source: "plugin: kit" })
  })

  test("any other skill is labelled with the folder it loads from", () => {
    const { home, project, config, origins } = setup()
    expect(label("loose", join(home, ".agents", "skills", "loose", "SKILL.md"), origins).source).toBe("~/.agents/skills")
    const synced = skill(join(home, ".claude", "skills", "synced", "1234", "pdf", "SKILL.md"))
    expect(label("pdf", synced, origins).source).toBe("~/.claude/skills")
    expect(label("own", skill(join(config, "skills", "own", "SKILL.md")), origins).source).toBe("~/.config/opencode/skills")
    expect(label("app", skill(join(project, ".opencode", "skills", "app", "SKILL.md")), origins).source).toBe(".opencode/skills")
    expect(label("flat", skill(join(project, ".opencode", "skills", "flat.md")), origins).source).toBe(".opencode/skills")
  })

  test("a session in the home folder still shows home folders with ~", () => {
    const { home, origins } = setup()
    const file = join(home, ".agents", "skills", "loose", "SKILL.md")
    expect(label("loose", file, { ...origins, project: home }).source).toBe("~/.agents/skills")
    expect(label("loose", file, { ...origins, project: "/" }).source).toBe("~/.agents/skills")
  })

  test("a skill found nowhere is unknown", () => {
    expect(label("gone", undefined, setup().origins)).toEqual({ source: "unknown" })
  })
})

describe("findOnDisk", () => {
  test("finds turned-off skills where OpenCode would load them, the higher-precedence folder first", () => {
    const { home, project, roots, origins } = setup()
    skill(join(home, ".claude", "skills", "synced", "1234", "pdf", "SKILL.md"), "Reads PDFs")
    const near = skill(join(project, ".opencode", "skills", "loose", "SKILL.md"))
    skill(join(home, ".agents", "skills", "nested", "a", "b", "c", "d", "e", "f", "deep", "SKILL.md"))
    const found = findOnDisk(new Set(["pdf", "loose", "locked", "deep", "gone"]), roots)
    expect([...found.keys()].sort()).toEqual(["locked", "loose", "pdf"])
    expect(found.get("loose")).toBe(near)
    expect(descriptionOf(found.get("pdf")!)).toBe("Reads PDFs")
    expect(label("locked", found.get("locked"), origins).source).toBe("owner/repo")
  })

  test("searches the extra folders it is given, such as a plugin's skills folder", () => {
    const { plugin, roots, origins } = setup()
    skill(join(plugin, "skills", "tool", "SKILL.md"))
    const found = findOnDisk(new Set(["tool"]), [...roots, join(plugin, "skills")])
    expect(label("tool", found.get("tool"), origins).source).toBe("plugin: kit")
  })
})