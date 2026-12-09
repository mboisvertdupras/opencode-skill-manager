import { existsSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname } from "node:path"
import { Plugin } from "@opencode/plugin"
import { configPath, deniedSkills, globalDirectory, readConfig, writeDenied } from "./config"
import { SkillManager, type Scope } from "./rpc"
import { descriptionOf, findOnDisk, label, lockedFolders, skillRoots } from "./sources"
import { due, globalLock, projectLock, readCheck, runCheck, runUpdate, skillsDirectory } from "./updates"

const HOUR = 60 * 60 * 1000

function real(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return undefined
  }
}

// The folder a skill's folder sits in, or a flat Markdown skill's folder.
const holder = (path: string) => (basename(path) === "SKILL.md" ? dirname(dirname(path)) : dirname(path))

export default Plugin.define({
  id: "skill-manager",
  async setup(ctx) {
    const files = () => ({ global: configPath(globalDirectory()), project: configPath(ctx.location.project.directory) })
    const denied = (file: string) => deniedSkills(readConfig(file) ?? "{}")
    const locks = () =>
      [globalLock(), projectLock(ctx.location.project.directory)].filter((lock) => existsSync(lock.file))

    // Checks each lock for updates about once a day, in the background.
    const tick = () => {
      for (const lock of locks()) if (due(readCheck(lock), Date.now())) void runCheck(lock)
    }
    const first = setTimeout(tick, 0)
    const timer = setInterval(tick, HOUR)

    // Every skill OpenCode lists or a config file turns off, with where it comes from.
    async function catalog() {
      const paths = files()
      const off = { global: denied(paths.global), project: denied(paths.project) }
      const [registered, plugins, servers] = await Promise.all([ctx.skill.list(), ctx.plugin.list(), ctx.mcp.list()])
      const listed = new Set(registered.data.map((skill) => skill.id))
      // A denied skill is gone from the registry, so it is looked up in the folders OpenCode loads skills from.
      const missing = new Set([...off.global, ...off.project].filter((id) => !listed.has(id)))
      const home = homedir()
      const roots = skillRoots(ctx.location.directory, home, globalDirectory())
      const holders = registered.data.flatMap((skill) => (skill.path.startsWith("skill://") ? [] : [holder(skill.path)]))
      const found = missing.size > 0 ? findOnDisk(missing, [...new Set([...roots, ...holders])]) : new Map<string, string>()
      const current = locks()
      const origins = {
        locked: new Map(current.flatMap((lock) => [...lockedFolders(lock.scope, lock.file, skillsDirectory(lock))])),
        plugins: plugins.data.flatMap((plugin) => {
          const directory = plugin.source.type === "local" ? real(plugin.source.path) : undefined
          return directory ? [{ id: plugin.id ?? basename(directory), directory }] : []
        }),
        servers: servers.data.map((server) => server.name),
        roots,
        home,
        project: ctx.location.project.directory,
      }
      const skills = [
        ...registered.data.map((skill) => ({ id: skill.id, description: skill.description, path: skill.path })),
        ...[...missing].map((id) => {
          const path = found.get(id)
          return { id, description: path && descriptionOf(path), path }
        }),
      ]
      return {
        paths,
        off,
        locks: current,
        skills: skills.map((skill) => ({ ...skill, ...label(skill.id, skill.path, origins) })),
      }
    }

    const registration = await ctx.rpc.register(SkillManager, {
      list: async () => {
        const { paths, off, locks, skills } = await catalog()
        const checks = new Map(locks.map((lock) => [lock.scope, readCheck(lock)]))
        const outdated = (scope: Scope, name: string) => checks.get(scope)?.outdated.includes(name) ?? false
        const checked: { global?: number; project?: number } = {}
        for (const [scope, check] of checks) if (check?.checkedAt) checked[scope] = check.checkedAt
        return {
          projectConfig: paths.project,
          checked,
          skills: skills
            .sort((a, b) => a.id.localeCompare(b.id))
            .map(({ id, description, source, locked }) => ({
              id,
              ...(description === undefined ? {} : { description }),
              global: !off.global.has(id),
              project: !off.project.has(id),
              source,
              ...(locked && outdated(locked.scope, locked.name) ? { update: locked.scope } : {}),
            })),
        }
      },
      set: async ({ id, scope, enabled }) => {
        const paths = files()
        writeDenied(paths[scope], id, !enabled)
        return { global: !denied(paths.global).has(id), project: !denied(paths.project).has(id) }
      },
      update: async ({ id }) => {
        const { locks, skills } = await catalog()
        const locked = skills.find((skill) => skill.id === id)?.locked
        const lock = locked && locks.find((item) => item.scope === locked.scope)
        if (!locked || !lock) return { ok: false, message: `The skills CLI did not install ${id}` }
        return runUpdate(lock, [locked.name])
      },
      updateAll: async ({ scope }) => {
        const lock = locks().find((item) => item.scope === scope)
        const names = (lock && readCheck(lock)?.outdated) ?? []
        if (!lock || names.length === 0) return { ok: true, message: "No updates to install" }
        return runUpdate(lock, names)
      },
    })
    return () => {
      clearTimeout(first)
      clearInterval(timer)
      return registration.dispose()
    }
  },
})