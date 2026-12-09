import { Plugin } from "@opencode/plugin"
import { configPath, deniedSkills, globalDirectory, readConfig, writeDenied } from "./config"
import { SkillManager } from "./rpc"

export default Plugin.define({
  id: "skill-manager",
  async setup(ctx) {
    const files = () => ({ global: configPath(globalDirectory()), project: configPath(ctx.location.project.directory) })
    const denied = (file: string) => deniedSkills(readConfig(file) ?? "{}")

    const registration = await ctx.rpc.register(SkillManager, {
      list: async () => {
        const paths = files()
        const off = { global: denied(paths.global), project: denied(paths.project) }
        // A denied skill is gone from the registry, so its ID comes from the config files.
        const skills = new Map<string, string | undefined>()
        for (const skill of (await ctx.skill.list()).data) skills.set(skill.id, skill.description)
        for (const id of [...off.global, ...off.project]) if (!skills.has(id)) skills.set(id, undefined)
        return {
          projectConfig: paths.project,
          skills: [...skills]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([id, description]) => ({
              id,
              ...(description === undefined ? {} : { description }),
              global: !off.global.has(id),
              project: !off.project.has(id),
            })),
        }
      },
      set: async ({ id, scope, enabled }) => {
        const paths = files()
        writeDenied(paths[scope], id, !enabled)
        return { global: !denied(paths.global).has(id), project: !denied(paths.project).has(id) }
      },
    })
    return () => registration.dispose()
  },
})