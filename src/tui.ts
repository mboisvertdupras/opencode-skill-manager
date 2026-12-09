import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { SkillManager, type Outcome, type Scope, type Skill } from "./rpc"

const STATES = {
  all: () => true,
  enabled: (skill: Skill) => skill.global && skill.project,
  disabled: (skill: Skill) => !skill.global || !skill.project,
  "update available": (skill: Skill) => skill.update !== undefined,
}
type State = keyof typeof STATES
const ORDER = Object.keys(STATES) as State[]
const ALL_SOURCES = ""

const state = (on: boolean) => (on ? "on " : "off")
const skillCount = (count: number) => `${count} skill${count === 1 ? "" : "s"}`

export default Plugin.define({
  id: "skill-manager.tui",
  setup(context) {
    const rpc = () => context.client.rpc(SkillManager)
    const toast = (options: Parameters<typeof context.ui.toast.show>[0]) => context.ui.toast.show(options)
    const fail = (message: string) => toast({ message, variant: "error" })

    async function open() {
      const location = context.location ?? context.data.location.default()
      const list = () =>
        rpc()
          .list(undefined, { location })
          .catch(() => undefined)
      const listed = await list()
      if (!listed) return fail("Could not reach the skill manager plugin")
      const [catalog, setCatalog] = createSignal(listed)
      const [filter, setFilter] = createSignal<State>("all")
      const [source, setSource] = createSignal(ALL_SOURCES)
      const skills = () => catalog().skills

      async function toggle(id: string, scope: Scope) {
        const skill = skills().find((item) => item.id === id)
        if (!skill) return
        const flags = await rpc()
          .set({ id, scope, enabled: !skill[scope] }, { location })
          .catch(() => undefined)
        if (!flags) return fail(`Could not change ${id}`)
        setCatalog((current) => ({
          ...current,
          skills: current.skills.map((item) => (item.id === id ? { ...item, ...flags } : item)),
        }))
      }

      async function pickSource() {
        const counts = new Map<string, number>()
        for (const skill of skills()) counts.set(skill.source, (counts.get(skill.source) ?? 0) + 1)
        const picked = await context.ui.dialog.select({
          title: "Show skills from",
          placeholder: "Filter sources",
          current: source(),
          options: [
            { title: "all sources", value: ALL_SOURCES, footer: String(skills().length) },
            ...[...counts]
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([name, count]) => ({ title: name, value: name, footer: String(count) })),
          ],
        })
        if (picked !== undefined) setSource(picked)
        show()
      }

      async function update(what: string, run: () => Promise<Outcome>) {
        toast({ message: `Updating ${what}…` })
        const outcome = await run().catch(() => undefined)
        if (!outcome) return fail(`Could not update ${what}`)
        toast({ message: outcome.message, variant: outcome.ok ? "success" : "error" })
        if (outcome.warning) toast({ title: "skills.sh audit", message: outcome.warning, variant: "warning", duration: 30_000 })
        const next = await list()
        if (next) setCatalog(next)
      }

      function updateOne(id: string) {
        if (!skills().find((skill) => skill.id === id)?.update) return toast({ message: `${id} has no update` })
        void update(id, () => rpc().update({ id }, { location }))
      }

      async function updateAll() {
        const outdated = skills().filter((skill) => skill.update)
        if (outdated.length === 0) return toast({ message: "No skill has an update" })
        const confirmed = await context.ui.dialog.confirm({
          title: "Update all",
          message: `Update ${skillCount(outdated.length)} with the skills CLI: ${outdated.map((skill) => skill.id).join(", ")}?`,
          label: { confirm: "Update" },
        })
        show()
        if (!confirmed) return
        for (const scope of new Set(outdated.map((skill) => skill.update!))) {
          const count = outdated.filter((skill) => skill.update === scope).length
          await update(`${skillCount(count)} (${scope})`, () => rpc().updateAll({ scope }, { location }))
        }
      }

      const option = (skill: Skill) => ({
        title: skill.id,
        value: skill.id,
        description: skill.description,
        footer: `${skill.update ? "↑ update  " : ""}${skill.source}  global ${state(skill.global)}  project ${state(skill.project)}`,
      })

      const checked = Object.values(catalog().checked)
      const placeholder =
        checked.length > 0
          ? `Filter skills · updates checked ${new Date(Math.min(...checked)).toLocaleString()}`
          : "Filter skills"

      function show() {
        void context.ui.dialog.select({
          // A getter, so the title follows the filters.
          get title() {
            const active = [filter() === "all" ? "" : filter(), source() && `source: ${source()}`].filter(Boolean)
            return ["Skill manager", ...active].join(" · ")
          },
          placeholder,
          options: skills().map(option),
          // Reading the signals here keeps the rows current after each toggle, update and filter change.
          search: (query) => {
            const needle = query.toLowerCase()
            return skills()
              .filter((skill) => STATES[filter()](skill) && (!source() || skill.source === source()))
              .filter((skill) => `${skill.id} ${skill.description ?? ""} ${skill.source}`.toLowerCase().includes(needle))
              .map(option)
          },
          actions: [
            { bind: "ctrl+g", title: "toggle global", onTrigger: (id) => void toggle(id, "global") },
            { bind: "ctrl+t", title: "toggle project", onTrigger: (id) => void toggle(id, "project") },
            {
              bind: "ctrl+s",
              title: "state",
              selection: "none",
              onTrigger: () => setFilter((current) => ORDER[(ORDER.indexOf(current) + 1) % ORDER.length]!),
            },
            { bind: "ctrl+r", title: "source", selection: "none", onTrigger: () => void pickSource() },
            { bind: "ctrl+u", title: "update", onTrigger: updateOne },
            { bind: "ctrl+a", title: "update all", selection: "none", onTrigger: () => void updateAll() },
          ],
        })
        context.ui.dialog.set({ size: "large" })
      }

      show()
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