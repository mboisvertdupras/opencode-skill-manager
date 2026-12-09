import { describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { configPath, deniedSkills, setDenied, writeDenied } from "./config"

const JSONC = `{
  // the user's own comment
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    "some-plugin", // trailing comment
  ],
  "policies": [
    { "action": "skill.use", "resource": "experimental-*", "effect": "deny" },
    { "action": "mcp.use", "resource": "github", "effect": "deny" },
  ],
}
`

describe("setDenied", () => {
  test("adds a deny statement to a file without policies", () => {
    const next = setDenied(`{\n  "model": "x"\n}\n`, "pdf", true)
    expect(deniedSkills(next)).toEqual(new Set(["pdf"]))
    expect(next).toContain(`"model": "x"`)
  })

  test("writes the first statement of an empty object on one line, and removing it leaves {}", () => {
    const next = setDenied("{}", "pdf", true)
    expect(next).toBe(`{\n  "policies": [\n    { "action": "skill.use", "resource": "pdf", "effect": "deny" }\n  ]\n}`)
    expect(setDenied(next, "pdf", false)).toMatch(/^\s*\{\s*\}\s*$/)
  })

  test("appends to existing policies and leaves wildcard and other statements alone", () => {
    const next = setDenied(JSONC, "pdf", true)
    expect(deniedSkills(next)).toEqual(new Set(["pdf"]))
    expect(next).toContain(`"resource": "experimental-*"`)
    expect(next).toContain(`"resource": "github"`)
    expect(next).toContain("// the user's own comment")
    expect(next).toContain("// trailing comment")
  })

  test("adding twice changes nothing the second time", () => {
    const once = setDenied(JSONC, "pdf", true)
    expect(setDenied(once, "pdf", true)).toBe(once)
  })

  test("removes the statement", () => {
    const next = setDenied(setDenied(JSONC, "pdf", true), "pdf", false)
    expect(deniedSkills(next)).toEqual(new Set())
  })

  test("removing a skill that is not denied changes nothing", () => {
    expect(setDenied(JSONC, "pdf", false)).toBe(JSONC)
  })

  test.each([
    ["policies with trailing commas", JSONC],
    ["no policies key", `{\n  // comment\n  "model": "x",\n}\n`],
    ["policies without trailing commas", `{\n  "policies": [\n    { "action": "mcp.use", "resource": "github", "effect": "deny" }\n  ]\n}\n`],
    ["an inline plugins array and no policies key", `{\n  "plugins": ["/path/to/plugin"]\n}\n`],
    ["an inline policies array", `{ "policies": [{ "action": "mcp.use", "resource": "github", "effect": "deny" }] }`],
  ])("off then on leaves a file with %s byte-identical", (_, text) => {
    expect(setDenied(setDenied(text, "pdf", true), "pdf", false)).toBe(text)
  })

  test("removes a statement between others without touching them", () => {
    const text = setDenied(setDenied(JSONC, "pdf", true), "docx", true)
    expect(setDenied(setDenied(text, "pdf", false), "docx", false)).toBe(JSONC)
  })
})

describe("writeDenied", () => {
  test("creates opencode.json when no config file exists", () => {
    const directory = mkdtempSync(join(tmpdir(), "skill-manager-"))
    const file = configPath(directory)
    expect(file).toBe(join(directory, "opencode.json"))
    writeDenied(file, "pdf", false)
    expect(existsSync(file)).toBe(false)
    writeDenied(file, "pdf", true)
    expect(deniedSkills(readFileSync(file, "utf8"))).toEqual(new Set(["pdf"]))
    writeDenied(file, "pdf", false)
    expect(existsSync(file)).toBe(false)
  })

  test("writes the existing .opencode/opencode.jsonc", () => {
    const directory = mkdtempSync(join(tmpdir(), "skill-manager-"))
    const file = join(directory, ".opencode", "opencode.jsonc")
    writeDenied(file, "seed", true)
    expect(configPath(directory)).toBe(file)
    writeFileSync(file, JSONC)
    writeDenied(configPath(directory), "pdf", true)
    writeDenied(configPath(directory), "pdf", false)
    expect(readFileSync(file, "utf8")).toBe(JSONC)
  })
})