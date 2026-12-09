import { Rpc } from "@opencode/plugin/rpc"
import { Schema } from "effect"

const Flags = Schema.Struct({ global: Schema.Boolean, project: Schema.Boolean })
const Skill = Schema.Struct({ id: Schema.String, description: Schema.optionalKey(Schema.String), ...Flags.fields })
export type Skill = typeof Skill.Type
export type Scope = keyof typeof Flags.Type

export const SkillManager = Rpc.define({
  id: "skill-manager",
  methods: {
    list: {
      input: Schema.toStandardSchemaV1(Schema.Undefined),
      output: Schema.toStandardSchemaV1(Schema.Struct({ projectConfig: Schema.String, skills: Schema.Array(Skill) })),
    },
    set: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ id: Schema.String, scope: Schema.Literals(["global", "project"]), enabled: Schema.Boolean }),
      ),
      output: Schema.toStandardSchemaV1(Flags),
    },
  },
  events: {},
})