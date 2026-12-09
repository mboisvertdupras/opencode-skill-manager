const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC = "/api/rpc/skill-manager/";
const SCOPES = [
    { id: "global", label: "Global" },
    { id: "project", label: "Project" },
];
const SWITCH_COLUMN = Object.freeze({ w: 64, align: "center" });
const NAME = Object.freeze({ size: 13, weight: "medium", truncate: true });
const DESCRIPTION = Object.freeze({ size: 12, color: "text-weak", truncate: true });

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Composer = ctx.GetService("Composer");
    const Toast = ctx.GetService("Toast");
    const changed = ctx.CreateSignal();
    const filter = ctx.CreateEditor();
    filter.Changed.Connect(() => {
        changed.Fire();
    });

    // The open dialog's location and what the server listed for it.
    let directory = "";
    let listed = { projectConfig: "", skills: [] };

    // The RPC route is a POST whose body carries the method's input. `list` takes none, and `{ input: null }` fails its schema.
    async function call(method, input) {
        const path = `${RPC}${method}?location%5Bdirectory%5D=${Server.EncodeUri(directory)}`;
        const response = await Server.RequestAsync("POST", path, input === undefined ? {} : { input });
        return response.ok && response.json ? response.json.output : undefined;
    }

    function toggle(skill, scope, enabled) {
        task.spawn(async () => {
            const flags = await call("set", { id: skill.id, scope, enabled });
            if (!flags) {
                Toast.Error(`Could not change ${skill.id}`);
                return;
            }
            skill.global = flags.global;
            skill.project = flags.project;
            changed.Fire();
        });
    }

    function row(skill) {
        const name = [ui.text(skill.id, NAME)];
        if (skill.description) {
            name.push(ui.text(skill.description, DESCRIPTION));
        }
        const switches = SCOPES.map((scope) =>
            ui.row(SWITCH_COLUMN, { key: scope.id }, [
                ui.switch({
                    checked: skill[scope.id],
                    label: `${scope.label}: ${skill.id}`,
                    onChange: (event) => {
                        toggle(skill, scope.id, event.checked === true);
                    },
                }),
            ])
        );
        return ui.row({ key: skill.id, gap: 8, align: "center", px: 16, py: 6 }, [
            ui.col({ grow: 1, shrink: true, minW: 0 }, name),
            ...switches,
        ]);
    }

    ctx.AddDialog({
        id: "manager",
        title: "Skill manager",
        size: "large",
        render: () => {
            const needle = filter.Text().toLowerCase();
            const rows = listed.skills
                .filter((skill) => `${skill.id} ${skill.description || ""}`.toLowerCase().includes(needle))
                .map(row);
            return ui.col({ w: "full", h: "full" }, [
                ui.dialogHeader({ title: "Skill manager", description: `Project switches write ${listed.projectConfig}` }),
                ui.row({ px: 16, pb: 8 }, [
                    ui.field({
                        editor: filter,
                        placeholder: "Filter skills",
                        icon: "search",
                        clearable: needle !== "",
                        w: "full",
                    }),
                ]),
                ui.row({ gap: 8, px: 16, pb: 4 }, [
                    ui.spacer(),
                    ...SCOPES.map((scope) =>
                        ui.row(SWITCH_COLUMN, { key: scope.id }, [ui.text(scope.label, DESCRIPTION)])
                    ),
                ]),
                ui.col({ key: "skills", w: "full", grow: 1, minH: 0, scrollY: true }, rows),
            ]);
        },
    });

    ctx.AddCommand({
        id: "open",
        title: "Skill manager",
        description: "Turn skills on or off globally or for this project",
        keywords: "skills enable disable",
        run() {
            if (!Composer.Active()) {
                Toast.Info("Open a session or a new draft first");
                return;
            }
            directory = Composer.Directory();
            task.spawn(async () => {
                const result = await call("list");
                if (!result) {
                    Toast.Error("Could not reach the skill manager plugin");
                    return;
                }
                listed = result;
                filter.SetText("");
                Dialog.Open("manager");
                filter.Focus();
            });
        },
    });
});