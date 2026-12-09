import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { SkillManager, type Scope, type Skill } from "./rpc"

const state = (on: boolean) => (on ? "on " : "off")

export default Plugin.define({
  id: "skill-manager.tui",
  setup(context) {
    const rpc = () => context.client.rpc(SkillManager)
    const fail = (message: string) => context.ui.toast.show({ message, variant: "error" })

    async function open() {
      const location = context.location ?? context.data.location.default()
      const listed = await rpc()
        .list(undefined, { location })
        .catch(() => undefined)
      if (!listed) return fail("Could not reach the skill manager plugin")
      const [skills, setSkills] = createSignal(listed.skills)

      async function toggle(id: string, scope: Scope) {
        const skill = skills().find((item) => item.id === id)
        if (!skill) return
        const flags = await rpc()
          .set({ id, scope, enabled: !skill[scope] }, { location })
          .catch(() => undefined)
        if (!flags) return fail(`Could not change ${id}`)
        setSkills((list) => list.map((item) => (item.id === id ? { ...item, ...flags } : item)))
      }

      const option = (skill: Skill) => ({
        title: skill.id,
        value: skill.id,
        description: skill.description,
        footer: `global ${state(skill.global)}  project ${state(skill.project)}`,
      })

      const closed = context.ui.dialog.select({
        title: "Skill manager",
        placeholder: "Filter skills",
        options: listed.skills.map(option),
        // Reading the signal here keeps the rows current after each toggle.
        search: (query) => {
          const needle = query.toLowerCase()
          return skills()
            .filter((skill) => `${skill.id} ${skill.description ?? ""}`.toLowerCase().includes(needle))
            .map(option)
        },
        actions: [
          { bind: "ctrl+g", title: "toggle global", onTrigger: (id) => void toggle(id, "global") },
          { bind: "ctrl+t", title: "toggle project", onTrigger: (id) => void toggle(id, "project") },
        ],
      })
      context.ui.dialog.set({ size: "large" })
      await closed
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "skill-manager.open",
          title: "Skill manager",
          group: "Skills",
          palette: true,
          slash: { name: "skill-manager" },
          run: open,
        },
      ],
    }))
  },
})