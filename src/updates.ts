import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import type { Outcome, Scope } from "./rpc"

/** A skills CLI lock file, and the folder its commands run in. */
export type Lock = { scope: Scope; file: string; directory: string }

/** The result of the last full `skills check` of a lock, as saved in the cache. */
export type Check = { checkedAt: number; outdated: string[] }

export const DAY = 24 * 60 * 60 * 1000
// A check that has held its claim this long died without releasing it.
const CLAIM_EXPIRES = 30 * 60 * 1000
const RUN_TIMEOUT = 10 * 60 * 1000
const CACHE = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "opencode-skill-manager")

/** The global lock, where the skills CLI keeps it. */
export function globalLock(): Lock {
  const state = process.env.XDG_STATE_HOME
  const file = state ? join(state, "skills", ".skill-lock.json") : join(homedir(), ".agents", ".skill-lock.json")
  return { scope: "global", file, directory: homedir() }
}

export function projectLock(project: string): Lock {
  return { scope: "project", file: join(project, "skills-lock.json"), directory: project }
}

/** The folder a lock's skills are installed in. */
export const skillsDirectory = (lock: Lock) => join(lock.directory, ".agents", "skills")

/** Whether a lock checked at `check` is due for another check at `now`. */
export const due = (check: Check | undefined, now: number) => !check || now - check.checkedAt >= DAY

const ANSI = /\x1b\[[0-9;]*m/g

/**
 * The skills `skills check` reports as outdated, or undefined when the run failed or its output is not understood.
 * It prints `↑ <name> has an update` for each one and exits 1 when there is any, or when local changes make skills differ
 * from the lock, which it reports with a `<n> skill(s) differ from skills-lock.json` line. A source it could not reach prints a
 * line starting with `✗` and may still exit 0, which would read as nothing outdated.
 */
export function parseCheck(code: number | null, output: string) {
  const text = output.replace(ANSI, "")
  if (/^\s*✗/m.test(text)) return undefined
  const names = [...text.matchAll(/^↑ (.+) has an update$/gm)].map((match) => match[1]!)
  const differs = /^\d+ skill\(s\) differ from skills-lock\.json/m.test(text)
  if (code === 0 || (code === 1 && (names.length > 0 || differs))) return names
}

const cacheFile = (lock: Lock, extension: string) =>
  join(CACHE, `${createHash("sha256").update(lock.file).digest("hex").slice(0, 16)}.${extension}`)

export function readCheck(lock: Lock): Check | undefined {
  try {
    const { checkedAt, outdated } = JSON.parse(readFileSync(cacheFile(lock, "json"), "utf8"))
    if (typeof checkedAt === "number" && Array.isArray(outdated)) return { checkedAt, outdated }
  } catch {}
}

function writeCheck(lock: Lock, check: Check) {
  const file = cacheFile(lock, "json")
  const temporary = `${file}.${process.pid}.tmp`
  writeFileSync(temporary, JSON.stringify({ lock: lock.file, ...check }))
  renameSync(temporary, file)
}

// One run per lock at a time, across plugin instances and processes: the claim is a file created only if absent.
function claim(lock: Lock): (() => void) | undefined {
  const file = cacheFile(lock, "running")
  mkdirSync(CACHE, { recursive: true })
  try {
    writeFileSync(file, String(process.pid), { flag: "wx" })
  } catch {
    const claimed = statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0
    if (Date.now() - claimed < CLAIM_EXPIRES) return undefined
    rmSync(file, { force: true })
    return claim(lock)
  }
  return () => rmSync(file, { force: true })
}

type Run = { code: number; stdout: string; stderr: string }

// `npx --yes skills@latest <args>` in the lock's folder. Undefined when npx could not be started or timed out.
function skills(lock: Lock, args: string[], env: Record<string, string> = {}) {
  const scope = lock.scope === "global" ? "-g" : "-p"
  return new Promise<Run | undefined>((resolve) => {
    execFile(
      "npx",
      ["--yes", "skills@latest", ...args, scope],
      { cwd: lock.directory, env: { ...process.env, ...env }, timeout: RUN_TIMEOUT, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== "number") return resolve(undefined)
        resolve({ code: error ? (error.code as number) : 0, stdout, stderr })
      },
    )
  })
}

// Checks `names`, or every skill when there are none, and saves what is outdated. Keeps the last result on failure.
async function checkClaimed(lock: Lock, names: string[]) {
  const run = await skills(lock, ["check", ...names], { DISABLE_TELEMETRY: "1" })
  const outdated = run && parseCheck(run.code, run.stdout)
  if (!outdated) return
  if (names.length === 0) return writeCheck(lock, { checkedAt: Date.now(), outdated })
  const before = readCheck(lock)
  const kept = (before?.outdated ?? []).filter((name) => !names.includes(name))
  writeCheck(lock, { checkedAt: before?.checkedAt ?? 0, outdated: [...new Set([...kept, ...outdated])] })
}

/** Runs a full `skills check` of `lock` unless another instance is already running one. Never throws. */
export async function runCheck(lock: Lock) {
  const release = claim(lock)
  if (!release) return
  try {
    await checkClaimed(lock, [])
  } catch {
  } finally {
    release()
  }
}

const lastLines = (text: string) => text.replace(ANSI, "").trim().split("\n").slice(-6).join("\n")

/** Runs `skills update <names> -y` for `lock`, then checks those skills again so their marks are current. */
export async function runUpdate(lock: Lock, names: string[]): Promise<Outcome> {
  const release = claim(lock)
  if (!release) return { ok: false, message: "The skills CLI is already checking or updating these skills. Try again shortly." }
  try {
    const run = await skills(lock, ["update", ...names, "-y"])
    await checkClaimed(lock, names)
    if (!run) return { ok: false, message: "Could not run npx skills@latest" }
    // The skills.sh security audit prints its findings on stderr and installs anyway under -y.
    const stderr = run.stderr.replace(ANSI, "").trim()
    const warning = stderr.includes("skills.sh") ? { warning: stderr } : {}
    if (run.code !== 0) return { ok: false, message: lastLines(run.stdout + "\n" + run.stderr), ...warning }
    return { ok: true, message: `Updated ${names.join(", ")}`, ...warning }
  } finally {
    release()
  }
}