// Checks every role file's tool lines. Three kinds of role:
//   fixed (architect, grader, reviewer): a `tools:` allowlist of reading, search, shell and the crew tools, nothing else;
//   listed (developer, qa): a `tools:` allowlist of their own tools plus the connector servers they use, by name.
//     Not an open list: the names of every tool in reach cost about 37,000 tokens at each start (measured);
//   open (pm, designer): no allowlist, since trackers, chat and design connectors have a different name for every
//     user; denied editing, publishing and the app's own surfaces. They run once per run.
// No role may start agents or drive the run's rail. Plain node, because `claude plugin test` cannot read files:
//   node tests/roles.check.mjs
// Exits 1 with one line per problem; prints one line per role when all is well.

import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'agents')
const ROLES = ['architect', 'designer', 'developer', 'grader', 'pm', 'qa', 'reviewer']
const FIXED = ['architect', 'grader', 'reviewer']
const FIXED_TOOLS = new Set(['Read', 'Grep', 'Glob', 'Bash', 'mcp__crew__*', 'mcp__crew__read', 'mcp__crew__submit'])
const EDIT_TOOLS = ['Edit', 'Write', 'NotebookEdit']
/** The lead's tools: no role starts a run or moves its rail. */
const LEAD_ONLY = ['mcp__crew__start_run', 'mcp__crew__set_phase']
/** What a role without an allowlist must still be denied: starting agents, and the app's own surfaces. */
const NEVER = ['Agent', ...LEAD_ONLY, 'mcp__ccd_session__*', 'mcp__visualize__*', 'mcp__terminal__*']
/** What must never be on a listed role's line: the app's own surfaces and everything at once. */
const NOT_LISTED = ['*', 'mcp__*', 'Agent', 'Task', 'SubagentHandback', 'SearchPlugins', 'mcp__claude-artifacts__*', 'mcp__visualize__*', 'mcp__ccd_session__*', 'mcp__terminal__*']
/** What each listed role needs on its line, and what must stay off it. */
const LISTED = {
  developer: { need: ['Read', 'Bash', 'Edit', 'Write', 'Skill', 'ToolSearch'], not: ['mcp__Claude_Browser__*'] },
  qa: { need: ['Read', 'Bash', 'ToolSearch', 'mcp__Claude_Browser__*', 'mcp__Claude_Code_iOS_Simulator__*'], not: EDIT_TOOLS },
}
/** What each role without an allowlist must be denied on top, and what it must keep. */
const UNLISTED = {
  pm: { deny: [...EDIT_TOOLS, 'mcp__claude-artifacts__publish_files', 'mcp__claude-artifacts__publish_version'], keep: [] },
  designer: { deny: [...EDIT_TOOLS, 'mcp__claude-artifacts__publish_files', 'mcp__claude-artifacts__publish_version'], keep: [] },
}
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
  const denyLines = front.filter(line => /^disallowedTools\s*:/.test(line))
  if (denyLines.length !== 1) {
    problems.push(`${role}: needs exactly one disallowedTools: line`)
    continue
  }
  const denied = namesOn(denyLines[0])
  if (new Set(denied).size !== denied.length) problems.push(`${role}: a tool is denied twice`)
  for (const name of LEAD_ONLY) if (!denied.includes(name)) problems.push(`${role}: must deny ${name}, which is the lead's`)

  if (!FIXED.includes(role) && LISTED[role] === undefined) {
    const rule = UNLISTED[role]
    if (rule === undefined) {
      problems.push(`${role}: an unknown role; add it to this check`)
      continue
    }
    if (toolLines.length > 0) problems.push(`${role}: has a tools: line, which would cut it off from connectors under other names`)
    for (const name of [...NEVER, ...rule.deny]) if (!denied.includes(name)) problems.push(`${role}: its disallowedTools: line must name ${name}`)
    for (const name of rule.keep) if (denied.includes(name)) problems.push(`${role}: needs ${name}`)
    // Denying every connector would undo the point of having no allowlist.
    for (const name of ['*', 'mcp__*']) if (denied.includes(name)) problems.push(`${role}: "${name}" would cut it off from every connector`)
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
  if (new Set(tools).size !== tools.length) problems.push(`${role}: a tool is listed twice`)
  if (!has('mcp__crew__*') && !(has('mcp__crew__read') && has('mcp__crew__submit'))) problems.push(`${role}: cannot reach the crew tools (mcp__crew__read and mcp__crew__submit)`)
  const listed = LISTED[role]
  if (listed === undefined) {
    for (const name of tools) if (!FIXED_TOOLS.has(name)) problems.push(`${role}: ${name} is more than reading, search, shell and the crew tools`)
    for (const name of ['Read', 'Bash']) if (!has(name)) problems.push(`${role}: needs ${name}`)
  } else {
    for (const name of listed.need) if (!has(name)) problems.push(`${role}: needs ${name}`)
    for (const name of [...NOT_LISTED, ...listed.not]) if (has(name)) problems.push(`${role}: ${name} does not belong on its line`)
  }
  // Memory adds Read, Write and Edit to an agent by itself, so a role that must not edit has to deny them.
  if (role !== 'developer') for (const name of EDIT_TOOLS) if (!denied.includes(name)) problems.push(`${role}: must deny ${name}, which is the developer's alone`)
  lines.push(`${role}: ${tools.length} tools: ${tools.join(', ')}`)
}

if (problems.length > 0) {
  console.error(problems.map(problem => `FAIL ${problem}`).join('\n'))
  process.exit(1)
}
console.log(lines.join('\n'))
console.log(`ok: ${lines.length} role files: ${FIXED.length + Object.keys(LISTED).length} with an allowlist, ${Object.keys(UNLISTED).length} without one and denied what they never use`)
