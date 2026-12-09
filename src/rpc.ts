import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const Scopes = Schema.Literals(["global", "project"])
const Flags = Schema.Struct({ global: Schema.Boolean, project: Schema.Boolean })
const Skill = Schema.Struct({
  id: Schema.String,
  description: Schema.optionalKey(Schema.String),
  ...Flags.fields,
  /** Where the skill comes from: a skills CLI source, `mcp: <server>`, `plugin: <id>`, or the folder it loads from. */
  source: Schema.String,
  /** The scope of the skills CLI lock that has an update for this skill. */
  update: Schema.optionalKey(Scopes),
})
// When each skills CLI lock was last checked for updates, in milliseconds since the epoch.
const Checked = Schema.Struct({ global: Schema.optionalKey(Schema.Number), project: Schema.optionalKey(Schema.Number) })
const Outcome = Schema.Struct({ ok: Schema.Boolean, message: Schema.String, warning: Schema.optionalKey(Schema.String) })
export type Skill = typeof Skill.Type
export type Outcome = typeof Outcome.Type
export type Scope = typeof Scopes.Type

export const SkillManager = Rpc.define({
  id: "skill-manager",
  methods: {
    list: {
      input: Schema.toStandardSchemaV1(Schema.Undefined),
      output: Schema.toStandardSchemaV1(
        Schema.Struct({ projectConfig: Schema.String, skills: Schema.Array(Skill), checked: Checked }),
      ),
    },
    set: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, scope: Scopes, enabled: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Flags),
    },
    update: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(Outcome),
    },
    updateAll: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ scope: Scopes })),
      output: Schema.toStandardSchemaV1(Outcome),
    },
  },
  events: {},
})