import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { DAY, due, parseCheck } from "./updates"

const fixture = (name: string) => readFileSync(join(import.meta.dir, "fixtures", name), "utf8")

describe("parseCheck", () => {
  test("reads every outdated skill from real `skills check -g` output", () => {
    const names = parseCheck(1, fixture("check-global.txt"))
    expect(names).toEqual(["pdf", "docx", "web-design-guidelines"])
  })

  test("reads the names through terminal colours", () => {
    expect(parseCheck(1, "\x1b[38;5;145m↑ pdf has an update\x1b[0m\n")).toEqual(["pdf"])
  })

  test("a clean exit means nothing is outdated", () => {
    expect(parseCheck(0, fixture("check-current.txt"))).toEqual([])
  })

  test("exit 1 with only local changes is a result with nothing outdated", () => {
    expect(parseCheck(1, fixture("check-local-changes.txt"))).toEqual([])
  })

  test("a run that could not reach a source is not a result, though the CLI exits 0 and calls everything current", () => {
    expect(parseCheck(0, fixture("check-offline.txt"))).toBeUndefined()
  })

  test("a failed run is not a result", () => {
    expect(parseCheck(null, "")).toBeUndefined()
    expect(parseCheck(127, "↑ pdf has an update")).toBeUndefined()
  })
})

describe("due", () => {
  test("a lock is checked when it never was, then again a day after the last check", () => {
    const now = Date.now()
    expect(due(undefined, now)).toBe(true)
    expect(due({ checkedAt: now - DAY + 60_000, outdated: [] }, now)).toBe(false)
    expect(due({ checkedAt: now - DAY, outdated: [] }, now)).toBe(true)
  })
})