const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const RPC = "/api/rpc/skill-manager/";
const SCOPES = [
    { id: "global", label: "Global" },
    { id: "project", label: "Project" },
];
const STATES = [
    { value: "all", label: "All", matches: () => true },
    { value: "enabled", label: "Enabled", matches: (skill) => skill.global && skill.project },
    { value: "disabled", label: "Disabled", matches: (skill) => !skill.global || !skill.project },
    { value: "update", label: "Update available", matches: (skill) => Boolean(skill.update) },
];
const ALL_SOURCES = "";
// The skills CLI can take minutes to update many skills; the server allows at most 300 seconds.
const UPDATE_TIMEOUT = 300;
const SWITCH_COLUMN = Object.freeze({ w: 64, align: "center" });
const SOURCE_COLUMN = Object.freeze({ w: 180 });
const UPDATE_COLUMN = Object.freeze({ w: 80, align: "center" });
const NAME = Object.freeze({ size: 13, weight: "medium", truncate: true });
const DESCRIPTION = Object.freeze({ size: 12, color: "text-weak", truncate: true });

const skillCount = (count) => `${count} skill${count === 1 ? "" : "s"}`;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Dialog = ctx.GetService("Dialog");
    const Composer = ctx.GetService("Composer");
    const Toast = ctx.GetService("Toast");
    const I18n = ctx.GetService("I18n");
    const changed = ctx.CreateSignal();
    const filter = ctx.CreateEditor();
    filter.Changed.Connect(() => {
        changed.Fire();
    });

    // The open dialog's location, what the server listed for it, and the filters.
    let directory = "";
    let listed = { projectConfig: "", skills: [], checked: {} };
    let state = "all";
    let source = ALL_SOURCES;
    // Skill IDs being updated, or "all".
    const updating = new Set();

    // The RPC route is a POST whose body carries the method's input. `list` takes none, and `{ input: null }` fails its schema.
    async function call(method, input, options) {
        const path = `${RPC}${method}?location%5Bdirectory%5D=${Server.EncodeUri(directory)}`;
        const response = await Server.RequestAsync("POST", path, input === undefined ? {} : { input }, options);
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

    // Runs one update call, shows its outcome, and lists the skills again so the marks are current.
    async function update(key, what, method, input) {
        updating.add(key);
        changed.Fire();
        const outcome = await call(method, input, { timeout: UPDATE_TIMEOUT });
        updating.delete(key);
        if (!outcome) {
            Toast.Error(`Could not update ${what}`, "The skills CLI may still be running. Reopen the manager to see where it got to.");
        } else if (outcome.ok) {
            Toast.Success(outcome.message);
        } else {
            Toast.Error(`Could not update ${what}`, outcome.message);
        }
        if (outcome && outcome.warning) {
            Toast.Show({ title: "skills.sh audit warning", description: outcome.warning, persistent: true });
        }
        const result = await call("list");
        if (result) {
            listed = result;
        }
        changed.Fire();
    }

    function updateAll(outdated) {
        task.spawn(async () => {
            const confirmed = await Dialog.ConfirmAsync({
                title: "Update all",
                body: `Update ${skillCount(outdated.length)} with the skills CLI: ${outdated.map((skill) => skill.id).join(", ")}`,
                confirmLabel: "Update",
            });
            if (!confirmed) {
                return;
            }
            for (const scope of SCOPES) {
                const count = outdated.filter((skill) => skill.update === scope.id).length;
                if (count > 0) {
                    await update("all", `${skillCount(count)} (${scope.id})`, "updateAll", { scope: scope.id });
                }
            }
        });
    }

    function row(skill) {
        const name = [ui.text(skill.id, NAME)];
        if (skill.description) {
            name.push(ui.text(skill.description, DESCRIPTION));
        }
        const action = skill.update
            ? ui.button({
                  text: "Update",
                  size: "small",
                  variant: "outline",
                  loading: updating.has(skill.id) || updating.has("all"),
                  label: `Update ${skill.id}`,
                  onPress: () => {
                      task.spawn(() => update(skill.id, skill.id, "update", { id: skill.id }));
                  },
              })
            : ui.spacer();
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
            ui.row(SOURCE_COLUMN, { key: "source" }, [ui.text(skill.source, DESCRIPTION)]),
            ui.row(UPDATE_COLUMN, { key: "update" }, [action]),
            ...switches,
        ]);
    }

    function sourceOptions() {
        const counts = new Map();
        for (const skill of listed.skills) {
            counts.set(skill.source, (counts.get(skill.source) || 0) + 1);
        }
        const options = [{ value: ALL_SOURCES, label: `All sources (${listed.skills.length})` }];
        for (const name of Array.from(counts.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
            options.push({ value: name, label: `${name} (${counts.get(name)})` });
        }
        return options;
    }

    function header() {
        // The older of the two locks' checks, when there is one.
        let oldest = 0;
        for (const scope of SCOPES) {
            const at = listed.checked[scope.id];
            if (at && (!oldest || at < oldest)) {
                oldest = at;
            }
        }
        const when = oldest ? ` Updates checked ${I18n.Date(oldest, "monthDayTime")}.` : "";
        return ui.dialogHeader({ title: "Skill manager", description: `Project switches write ${listed.projectConfig}.${when}` });
    }

    ctx.AddDialog({
        id: "manager",
        title: "Skill manager",
        size: "large",
        render: () => {
            const needle = filter.Text().toLowerCase();
            const matches = STATES.find((item) => item.value === state).matches;
            const rows = listed.skills
                .filter((skill) => matches(skill) && (source === ALL_SOURCES || skill.source === source))
                .filter((skill) => `${skill.id} ${skill.description || ""} ${skill.source}`.toLowerCase().includes(needle))
                .map(row);
            const outdated = listed.skills.filter((skill) => skill.update);
            const controls = [
                ui.field({ editor: filter, placeholder: "Filter skills", icon: "search", clearable: needle !== "", grow: 1, shrink: true, minW: 0 }),
                ui.select({
                    key: "state",
                    label: "Show",
                    value: state,
                    options: STATES.map((item) => ({ value: item.value, label: item.label })),
                    onChange: (event) => {
                        state = event.value;
                        changed.Fire();
                    },
                }),
                ui.select({
                    key: "source",
                    label: "Source",
                    value: source,
                    options: sourceOptions(),
                    maxW: 260,
                    onChange: (event) => {
                        source = event.value;
                        changed.Fire();
                    },
                }),
            ];
            if (outdated.length > 0) {
                controls.push(
                    ui.button({
                        key: "update-all",
                        text: `Update all (${outdated.length})`,
                        variant: "primary",
                        loading: updating.size > 0,
                        onPress: () => {
                            updateAll(outdated);
                        },
                    })
                );
            }
            return ui.col({ w: "full", h: "full" }, [
                header(),
                ui.row({ gap: 8, align: "center", px: 16, pb: 8 }, controls),
                ui.row({ gap: 8, px: 16, pb: 4 }, [
                    ui.spacer(),
                    ui.row(SOURCE_COLUMN, { key: "source" }, [ui.text("Source", DESCRIPTION)]),
                    ui.row(UPDATE_COLUMN, { key: "update" }, []),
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
        description: "Turn skills on or off globally or for this project, and update them",
        keywords: "skills enable disable update source",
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
                state = "all";
                source = ALL_SOURCES;
                filter.SetText("");
                Dialog.Open("manager");
                filter.Focus();
            });
        },
    });
});