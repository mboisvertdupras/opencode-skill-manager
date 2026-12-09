import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { applyEdits, findNodeAtLocation, getNodeValue, modify, parseTree, type Edit, type Node } from "jsonc-parser"

const CANDIDATES = ["opencode.json", "opencode.jsonc", ".opencode/opencode.json", ".opencode/opencode.jsonc"]
const FORMAT = { formattingOptions: { tabSize: 2, insertSpaces: true } }

/** OpenCode's global config directory, resolved the way its `Global` service does. */
export function globalDirectory() {
  return process.env.OPENCODE_CONFIG_DIR ?? join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
}

/** The config file in `directory` that `opencode mcp add` writes: the first that exists, else `opencode.json`. */
export function configPath(directory: string) {
  const paths = CANDIDATES.map((name) => join(directory, name))
  return paths.find((path) => statSync(path, { throwIfNoEntry: false })?.isFile()) ?? paths[0]!
}

function parsed(text: string) {
  const root = parseTree(text, undefined, { allowTrailingComma: true })
  const node = root && findNodeAtLocation(root, ["policies"])
  return { root, policies: node?.type === "array" ? node : undefined }
}

// The skill ID of a `skill.use` deny statement for one skill, not a wildcard pattern.
function exactDeny(node: Node): string | undefined {
  const value: unknown = getNodeValue(node)
  if (typeof value !== "object" || value === null) return
  const { action, resource, effect } = value as Record<string, unknown>
  if (action !== "skill.use" || effect !== "deny" || typeof resource !== "string") return
  return /[*?]/.test(resource) ? undefined : resource
}

/** The skill IDs that `text` turns off with an exact deny statement. */
export function deniedSkills(text: string) {
  return new Set((parsed(text).policies?.children ?? []).flatMap((node) => exactDeny(node) ?? []))
}

// Statements and the `policies` key are added and removed by hand, so a remove exactly undoes an add and nothing
// next to them moves: jsonc-parser's formatter would reflow the neighbouring line.

const end = (node: Node) => node.offset + node.length

function commaAfter(text: string, node: Node) {
  const gap = /^\s*,/.exec(text.slice(end(node)))
  return gap ? end(node) + gap[0].length - 1 : undefined
}

// Where the blanks before `offset` start: its line's newline when only blanks precede it on the line.
function blanksBefore(text: string, offset: number) {
  let start = offset
  while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) start--
  return text[start - 1] === "\n" ? start - 1 : start
}

const indentOf = (text: string, node: Node) => text.slice(blanksBefore(text, node.offset), node.offset)

// Puts `content` after the last of `siblings`, laid out like it, keeping a trailing comma if it has one.
function append(text: string, siblings: Node[], content: string): Edit {
  const last = siblings.at(-1)!
  const indent = indentOf(text, last)
  const comma = commaAfter(text, last)
  if (comma === undefined) return { offset: end(last), length: 0, content: `,${indent}${content}` }
  return { offset: comma + 1, length: 0, content: `${indent}${content},` }
}

// Removes `siblings[index]` with the blanks before it and the comma that separates it.
function cut(text: string, siblings: Node[], index: number): Edit[] {
  const node = siblings[index]!
  const start = blanksBefore(text, node.offset)
  const comma = commaAfter(text, node)
  if (comma !== undefined) return [{ offset: start, length: comma + 1 - start, content: "" }]
  const previous = commaAfter(text, siblings[index - 1]!)!
  return [
    { offset: previous, length: 1, content: "" },
    { offset: start, length: end(node) - start, content: "" },
  ]
}

function add(text: string, id: string) {
  const { root, policies } = parsed(text)
  const line = `{ "action": "skill.use", "resource": ${JSON.stringify(id)}, "effect": "deny" }`
  if (policies?.children?.length) return applyEdits(text, [append(text, policies.children, line)])
  const properties = root?.type === "object" ? (root.children ?? []) : []
  if (policies || properties.length === 0) {
    // modify spreads an object over several lines, so write an empty array and fill it with the one-line form.
    const empty = applyEdits(text, modify(text, ["policies"], [], FORMAT))
    const array = parsed(empty).policies!
    const indent = indentOf(empty, array.parent!)
    return applyEdits(empty, [{ offset: array.offset, length: array.length, content: `[${indent}  ${line}${indent}]` }])
  }
  const indent = indentOf(text, properties.at(-1)!)
  const array = indent.startsWith("\n") ? `[${indent}  ${line}${indent}]` : `[${line}]`
  return applyEdits(text, [append(text, properties, `"policies": ${array}`)])
}

function remove(text: string, index: number) {
  const { root, policies } = parsed(text)
  const statements = policies!.children!
  if (statements.length > 1) return applyEdits(text, cut(text, statements, index))
  const properties = root!.children!
  if (properties.length === 1) return applyEdits(text, modify(text, ["policies"], undefined, FORMAT))
  return applyEdits(text, cut(text, properties, properties.indexOf(policies!.parent!)))
}

/** `text` with the deny statement for `id` added, or every one removed, leaving the rest of the file as it was. */
export function setDenied(text: string, id: string, denied: boolean) {
  const matches = (parsed(text).policies?.children ?? []).flatMap((node, index) => (exactDeny(node) === id ? [index] : []))
  if (denied) return matches.length > 0 ? text : add(text, id)
  return matches.toReversed().reduce(remove, text)
}

/** Reads `file`, or undefined when it does not exist. */
export function readConfig(file: string) {
  try {
    return readFileSync(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined
    throw error
  }
}

/** Adds or removes the deny statement for `id` in `file`, creating the file to add one and deleting it once a remove empties it. */
export function writeDenied(file: string, id: string, denied: boolean) {
  const text = readConfig(file) ?? "{}\n"
  const next = setDenied(text, id, denied)
  if (next === text) return
  if (/^\s*\{\s*\}\s*$/.test(next)) return rmSync(file)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, next)
}