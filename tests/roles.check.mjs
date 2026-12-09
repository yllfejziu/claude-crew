// Checks every role file's tools: the five roles that work on the code have an allowlist, and the two that read the
// outside world (PM, designer) have none and are denied editing. Plain node, because `claude plugin test` cannot read files:
//   node tests/roles.check.mjs
// Exits 1 with one line per problem; prints one line per role when all is well.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'agents')
const ROLES = ['architect', 'designer', 'developer', 'grader', 'pm', 'qa', 'reviewer']
/** The roles that only read, search, run commands and use the crew tools: nothing else may be on their line. */
const FIXED = ['architect', 'grader', 'reviewer']
const FIXED_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Bash', 'mcp__crew__*', 'mcp__crew__read', 'mcp__crew__submit'])
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit']
/** The roles that read trackers, chat and Figma, once per run: no allowlist, so every connector stays in reach. */
const OPEN = ['designer', 'pm']
const namesOn = line =>
  line
    .replace(/^\w+\s*:/, '')
    .split(',')
    .map(name => name.trim())
    .filter(name => name !== '')

const problems = []
const lines = []
const files = readdirSync(dir).filter(name => name.endsWith('.md')).sort()
const found = files.map(name => name.slice(0, -3))
for (const role of ROLES) if (!found.includes(role)) problems.push(`${role}: agents/${role}.md is missing`)

for (const file of files) {
  const role = file.slice(0, -3)
  const text = readFileSync(join(dir, file), 'utf8')
  const parts = text.split(/^---[ \t]*$/m)
  if (!text.startsWith('---') || parts.length < 3) {
    problems.push(`${role}: no frontmatter`)
    continue
  }
  const front = parts[1].split('\n')
  const toolLines = front.filter(line => /^tools\s*:/.test(line))
  if (OPEN.includes(role)) {
    if (toolLines.length > 0) problems.push(`${role}: has a tools: line, which would cut it off from connectors under other names`)
    const denied = front.filter(line => /^disallowedTools\s*:/.test(line)).flatMap(namesOn)
    for (const name of ['Edit', 'Write', 'Agent']) if (!denied.includes(name)) problems.push(`${role}: its disallowedTools: line must name ${name}`)
    lines.push(`${role}: no allowlist; denied: ${denied.join(', ')}`)
    continue
  }
  if (toolLines.length !== 1) {
    problems.push(`${role}: ${toolLines.length === 0 ? 'no tools: line, so the role would get every tool of the session' : 'more than one tools: line'}`)
    continue
  }
  const tools = namesOn(toolLines[0])
  if (tools.length === 0) {
    problems.push(`${role}: its tools: line names no tool`)
    continue
  }
  const has = name => tools.includes(name)
  // An allowlist that lets everything in is none. `mcp__*` takes no tool on a tools: line (the engine reads it only
  // on disallowedTools), so it would only look like reach the role does not have.
  for (const name of ['*', 'mcp__*']) if (has(name)) problems.push(`${role}: "${name}" is not a tool allowlist entry`)
  if (new Set(tools).size !== tools.length) problems.push(`${role}: a tool is listed twice`)
  if (!has('mcp__crew__*') && !(has('mcp__crew__read') && has('mcp__crew__submit'))) problems.push(`${role}: cannot reach the crew tools (mcp__crew__read and mcp__crew__submit)`)
  // No role starts agents of its own, and the engine adds a subagent's hand-back tool itself.
  for (const name of ['Agent', 'Task', 'SubagentHandback']) if (has(name)) problems.push(`${role}: ${name} does not belong on a role's line`)
  if (FIXED.includes(role)) {
    for (const name of tools) if (!FIXED_TOOLS.has(name)) problems.push(`${role}: ${name} is more than reading, search, shell and the crew tools`)
  } else if (!has('ToolSearch')) {
    problems.push(`${role}: no ToolSearch, so it cannot load the connector tools its line names`)
  }
  for (const name of EDIT_TOOLS) {
    if (role === 'developer' ? name !== 'NotebookEdit' && !has(name) : has(name)) problems.push(`${role}: ${role === 'developer' ? `needs ${name}` : `${name} is the developer's alone`}`)
  }
  for (const name of ['Read', 'Bash']) if (!has(name)) problems.push(`${role}: needs ${name}`)
  lines.push(`${role}: ${tools.length} tools: ${tools.join(', ')}`)
}

if (problems.length > 0) {
  console.error(problems.map(problem => `FAIL ${problem}`).join('\n'))
  process.exit(1)
}
console.log(lines.join('\n'))
console.log(`ok: ${lines.length} role files: ${lines.length - OPEN.length} with an explicit tool allowlist, ${OPEN.length} without one and denied editing and spawning agents`)
