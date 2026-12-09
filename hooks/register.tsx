import { atom, read, update } from 'claude-code'
import type { EngineInterface, PluginOptions, Register } from 'claude-code'

import type { AgentRun, DiffFile, Run, RunGit, Size } from '../types'
import {
  EMPTY_RUN,
  KINDS,
  activityOf,
  acted,
  artifactLabel,
  artifactName,
  bandLine,
  boardAlt,
  boardLines,
  boardDrawing,
  finished,
  fullStamp,
  isRunOpen,
  evidenceText,
  factsText,
  hasConstraintsSection,
  gradedTree,
  latestParts,
  parseSubmission,
  phaseForRole,
  phaseSet,
  runIdOf,
  setClock,
  shortId,
  spawned,
  spent,
  startRun,
  reportDebts,
  statusText,
  stepped,
  structuredOf,
  submitted,
  type View,
} from './board'
import { baseOf, checkoutOf, diffTo, treeOf, treeOfCommit } from './git'

const PANE = 'crew-board'
const TITLE = 'Crew'
const TOOL = 'mcp__crew__'

const runState = atom({ plugin: 'crew', key: 'run' } as const, EMPTY_RUN, { shape: 'run-1' })
const agentsState = atom({ plugin: 'crew', key: 'agents' } as const, [] as AgentRun[], { shape: 'agents-1' })
const nowState = atom({ plugin: 'crew', key: 'now' } as const, 0)
const hiddenState = atom({ plugin: 'crew', key: 'hidden' } as const, '')

type Settings = { autoOpen: boolean; runsFolder: string; timeZone: string; timeLabel: string; notes: string }

function readSettings(options: PluginOptions): Settings {
  return {
    autoOpen: options.autoOpenBoard !== false,
    runsFolder: typeof options.runsFolder === 'string' && options.runsFolder.trim() !== '' ? options.runsFolder.trim() : '~/.claude/crew/runs',
    timeZone: typeof options.timeZone === 'string' ? options.timeZone : '',
    timeLabel: typeof options.timeLabel === 'string' ? options.timeLabel : '',
    notes: typeof options.notes === 'string' ? options.notes.trim().slice(0, 4_000) : '',
  }
}

const TONE = { title: undefined, normal: undefined, dim: undefined, ok: '#22C55E', bad: '#EF4444', active: '#A78BFA' } as const

async function viewOf($: EngineInterface): Promise<View> {
  const [run, agents, ticked] = await Promise.all([read($, runState), read($, agentsState), read($, nowState)])
  return { run, agents, now: Math.max(ticked, await $.clock.now()) }
}

async function openBoard($: EngineInterface): Promise<boolean> {
  const opened = await $.ui.open({ id: PANE, title: TITLE })
  return opened.isPlaced
}

/** Redraws durations while anything runs; quiet otherwise. */
async function tick($: EngineInterface): Promise<void> {
  const [run, agents] = await Promise.all([read($, runState), read($, agentsState)])
  const at = await $.clock.now()
  const isBusy = agents.some(a => a.status === 'running') || (isRunOpen(run) && at - run.startedAt < 3 * 3_600_000)
  if (isBusy) await update($, nowState, () => at)
}

async function folderFor($: EngineInterface, settings: Settings): Promise<string> {
  const home = (await $.env.get('HOME')) ?? ''
  return settings.runsFolder.replace(/^~(?=\/|$)/, home).replace(/\/+$/, '')
}

/** What a run's change is measured from when the lead names no base: the code as the run found it. */
const FROM_START = 'the code when the run started'

/**
 * What the run knows about its checkout: where it is, what the change is measured from, and the tree it starts on.
 * A run that builds measures from the code as it found it, committed or not, so the change file holds what the run
 * changed and nothing the branch already had. A run that reviews or tests existing work is given its base, and gets
 * its change file at once.
 */
async function gitFor($: EngineInterface, dir: string, givenCheckout: string | undefined, givenBase: string | undefined): Promise<RunGit> {
  const top = await checkoutOf($, givenCheckout)
  if (!top.ok || top.value === '') return { checkout: givenCheckout ?? '', base: '', baseFrom: '', problem: top.ok ? 'git named no checkout' : top.why }
  const checkout = top.value
  const start = await treeOf($, checkout)
  if (givenBase === undefined) return start.ok ? { checkout, base: start.value, baseFrom: FROM_START, startTree: start.value } : { checkout, base: '', baseFrom: '', problem: start.why }
  const base = await baseOf($, checkout, givenBase)
  const git: RunGit = { checkout, base: base.ok ? base.sha : '', baseFrom: base.ok ? base.from : '', ...(start.ok ? { startTree: start.value } : {}) }
  if (!base.ok) return { ...git, problem: base.why }
  if (!start.ok) return { ...git, problem: start.why }
  const baseTree = await treeOfCommit($, checkout, base.sha)
  if (baseTree.ok && baseTree.value !== start.value) {
    const path = `${dir}/change.diff`
    if ((await diffTo($, checkout, base.sha, start.value, path)).ok) return { ...git, change: { path, from: base.sha, to: start.value } }
  }
  return git
}

async function startRunCall($: EngineInterface, settings: Settings, input: Record<string, unknown>): Promise<string> {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  const size = input.size === 'S' || input.size === 'M' || input.size === 'L' ? (input.size as Size) : null
  if (title === '' || size === null) return 'start_run needs a title and a size (S, M or L).'
  const phases = Array.isArray(input.phases)
    ? input.phases
        .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
        .map(p => ({ id: String(p.id ?? '').trim(), label: String(p.label ?? p.id ?? '').trim() }))
        .filter(p => p.id !== '')
    : []
  const at = await $.clock.now()
  const id = runIdOf(title, at)
  const dir = `${await folderFor($, settings)}/${id}`
  const task = typeof input.task === 'string' ? input.task : ''
  const repo = typeof input.repo === 'string' ? input.repo : ''
  const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined)
  const started = startRun({ title, size, task, repo, phases }, at, dir, id)
  await $.fs.write(
    `${dir}/task.md`,
    [`# ${title}`, '', `- Size: ${size}`, `- Repo: ${repo || 'not given'}`, `- Started: ${fullStamp(at)}`, '', '## Request', '', task || '(not given)', ''].join('\n'),
  )
  // After the task file, so the run folder exists for the change file; a git failure never stops a run.
  const git = await gitFor($, dir, text(input.checkout), text(input.base)).catch((): RunGit => ({ checkout: '', base: '', baseFrom: '', problem: 'git did not run' }))
  const run: Run = { ...started, git }
  const gitLine =
    git.checkout !== '' && git.base !== ''
      ? `Checkout: ${git.checkout}, diff base ${shortId(git.base)} (${git.baseFrom}). Each build submit records the code's tree id and writes the change file${git.change === undefined ? '' : `; what already differs from that base is in ${git.change.path}`}.${git.problem === undefined ? '' : ` Git: ${git.problem}.`}`
      : git.checkout !== '' && git.startTree !== undefined
        ? `Checkout: ${git.checkout}. Git: ${git.problem ?? 'no diff base'}. Builds record a tree id but no change file: start the run again with a base git knows, or without one.`
        : `Git: ${git.problem ?? 'no checkout'}. The run goes on without tree ids or change files${git.checkout === '' ? '' : ' until git answers in the checkout'}.`
  const before = await read($, runState)
  const replaced = isRunOpen(before) ? `\nNote: the run "${before.title}" was still open (it has no report). Its folder stays as it is: ${before.dir}` : ''
  await update($, runState, () => run)
  // A new run keeps only the agents still working.
  await update($, agentsState, list => list.filter(a => a.status === 'running'))
  await update($, nowState, () => at)
  if (settings.autoOpen) void openBoard($).catch(() => undefined)
  return [
    `Run ${id} started. Run folder: ${dir} (outside the repo; roles read and write it only through ${TOOL}read and ${TOOL}submit).`,
    `Phases: ${run.phases.map(p => `${p.id} (${p.label})`).join(', ')}. Move them with ${TOOL}set_phase.`,
    gitLine,
    `Where the run stands, with times and cost, at any point: ${TOOL}read with kind "status".${replaced}`,
  ].join('\n')
}

async function setPhaseCall($: EngineInterface, input: Record<string, unknown>): Promise<string> {
  const id = typeof input.phase === 'string' ? input.phase.trim() : ''
  const state = input.state
  if (state !== 'active' && state !== 'done' && state !== 'failed' && state !== 'skipped' && state !== 'pending') {
    return 'state must be active, done, failed, skipped or pending.'
  }
  const run = await read($, runState)
  if (run.id === '') return `No crew run is open: start one with ${TOOL}start_run.`
  const moved = phaseSet(run, id, state, typeof input.note === 'string' ? input.note.slice(0, 200) : '', await $.clock.now())
  if (typeof moved === 'string') return moved
  await update($, runState, () => moved)
  return `ok: ${id} is ${state}`
}

/** What a submit learned from git: the tree id for the artifact, the files it wrote, and the words for the answer. */
type Code = { note: string; tree?: string; change?: DiffFile; fix?: DiffFile; isBuild?: boolean }

/**
 * The git side of a submit. A whole build (no part) records the code's tree id and writes the whole change into the
 * run folder, and in a fix round the fix alone (graded tree to this tree). A grade records the tree it judged.
 * A stream's build and every other kind do no git. A failure is a sentence in the answer, never an error.
 */
async function codeFor($: EngineInterface, run: Run, kind: string, part: string): Promise<Code> {
  const isBuild = kind === 'build' && part === ''
  if (!isBuild && kind !== 'grade') return { note: '' }
  const git = run.git
  const missing = (why: string): Code =>
    isBuild ? { note: ` Not recorded: the tree id and change file (${why}).`, isBuild } : { note: ` Its tree id could not be recorded (${why}): the report compares times instead.` }
  if (git === undefined || git.checkout === '') return missing(git?.problem ?? 'this run was started without a checkout')
  const tree = await treeOf($, git.checkout)
  if (!tree.ok) return missing(tree.why)
  if (!isBuild) return { note: ` Judged on tree ${shortId(tree.value)}.`, tree: tree.value }
  let note = ` Tree ${tree.value}`
  let change: DiffFile | undefined
  if (git.base === '') note += `. Not recorded: the change file (${git.problem ?? 'no diff base'})`
  else {
    const path = `${run.dir}/change.diff`
    const wrote = await diffTo($, git.checkout, git.base, tree.value, path)
    if (wrote.ok) change = { path, from: git.base, to: tree.value }
    note += wrote.ok ? `; change file ${path} (base ${shortId(git.base)} → ${shortId(tree.value)})` : `. Not recorded: the change file (${wrote.why})`
  }
  let fix: DiffFile | undefined
  const graded = gradedTree(run)
  if (run.round >= 1 && graded !== undefined && graded !== tree.value) {
    const path = `${run.dir}/fix.diff`
    if ((await diffTo($, git.checkout, graded, tree.value, path)).ok) {
      fix = { path, from: graded, to: tree.value }
      note += `; fix file ${path} (graded ${shortId(graded)} → ${shortId(tree.value)})`
    }
  }
  return { note: `${note}.`, tree: tree.value, isBuild, ...(change === undefined ? {} : { change }), ...(fix === undefined ? {} : { fix }) }
}

async function submitCall($: EngineInterface, input: Record<string, unknown>, agentId: string | undefined): Promise<{ text: string; isError: boolean }> {
  const parsed = parseSubmission(input)
  if (typeof parsed === 'string') return { text: parsed, isError: true }
  const run = await read($, runState)
  if (run.id === '') return { text: `No crew run is open: the lead starts one with ${TOOL}start_run.`, isError: true }
  // The report closes the run, so it is where a left-out check is caught: the tool refuses, the lead decides.
  const debts = parsed.kind === 'report' ? reportDebts(run) : []
  if (debts.length > 0) {
    return {
      text: `The run is not ready for its report:\n- ${debts.join('\n- ')}\nRun what is missing. When it is left out on purpose (the user called the run off, a role could add nothing), mark that phase skipped with ${TOOL}set_phase and a note that says why, then submit the report again.`,
      isError: true,
    }
  }
  const agents = await read($, agentsState)
  const by = agentId === undefined ? 'lead' : agents.find(a => a.id === agentId)?.role ?? 'agent'
  const at = await $.clock.now()
  const name = artifactName(run, parsed.kind, parsed.part)
  const path = `${run.dir}/${name}.md`
  const partNote = parsed.part === '' ? '' : ` (${parsed.part})`
  await $.fs.write(path, `<!-- ${parsed.kind}${partNote} by ${by} · ${fullStamp(at)} -->\n\n${parsed.markdown}\n`)
  const structured = structuredOf(parsed)
  if (structured !== null) await $.fs.write(`${run.dir}/${name}.json`, `${JSON.stringify(structured, null, 2)}\n`)
  // The deliverable is saved; only now the git work, which may fail or take long without losing it.
  const code = await codeFor($, run, parsed.kind, parsed.part).catch((): Code => ({ note: ' Not recorded: the tree id (git did not run).' }))
  // The saved file names the code it is about, so the run folder alone tells which build was graded.
  if (code.tree !== undefined) await $.fs.write(path, `<!-- ${parsed.kind}${partNote} by ${by} · ${fullStamp(at)} · tree ${code.tree} -->\n\n${parsed.markdown}\n`).catch(() => undefined)
  const next = await update($, runState, current => {
    const artifact = { kind: parsed.kind, path, summary: parsed.summary, round: current.round, at, by, ...(parsed.part === '' ? {} : { part: parsed.part }), ...(code.tree === undefined ? {} : { tree: code.tree }) }
    const after = submitted(current, parsed, artifact)
    if (!code.isBuild || after.git === undefined) return after
    // A whole build replaces the change file; a fix file from an earlier round never outlives it. A build whose
    // tree was not recorded leaves no change file behind either: the old one is not this build's code.
    const { fix: _old, change: before, ...kept } = after.git
    const change = code.tree === undefined ? undefined : (code.change ?? before)
    return { ...after, git: { ...kept, ...(change === undefined ? {} : { change }), ...(code.fix === undefined ? {} : { fix: code.fix }) } }
  })
  // A finished run keeps the board as text: its times, tokens and cost outlive the session.
  if (parsed.kind === 'report') await $.fs.write(`${run.dir}/status.md`, `${statusText(await viewOf($))}\n`).catch(() => undefined)
  const graded = parsed.kind === 'grade' && next.score !== null ? ` Graded ${next.verdict} ${next.score}/100 (round ${next.round}).` : ''
  // Roles get the constraints from the field alone: a list that is only in the markdown would reach none of them.
  const unsent =
    parsed.kind === 'brief' && parsed.constraints.length === 0 && hasConstraintsSection(parsed.markdown)
      ? ' Its markdown has a Constraints section, but no `constraints` were passed: the roles will not get them with their facts. Submit the brief again with `constraints`, one string each.'
      : ''
  return { text: `Saved the ${parsed.kind}${partNote} to ${path}.${graded}${code.note}${unsent}`, isError: false }
}

async function readCall($: EngineInterface, input: Record<string, unknown>, agentId: string | undefined): Promise<string> {
  const kind = typeof input.kind === 'string' ? input.kind : ''
  const run = await read($, runState)
  if (run.id === '') return `No crew run is open: the lead starts one with ${TOOL}start_run.`
  // The status is the lead's: it carries every role's summary, the developer's included, so no role reads it.
  if (kind === 'status') return agentId === undefined ? statusText(await viewOf($)) : "The status is the lead's view of the run. Read the artifacts your brief names instead."
  if (kind === 'task') return await $.fs.read(`${run.dir}/task.md`).catch(() => 'The task file is missing.')
  if (kind === 'evidence') {
    if (agentId !== undefined) return 'The check record is for the lead, when it ships the change.'
    // Its first line compares the code as it is now with the code that was graded, by tree id.
    const checkout = run.git?.checkout ?? ''
    if (checkout === '') return evidenceText(run, { why: run.git?.problem === undefined ? 'this run recorded no checkout' : `git: ${run.git.problem}` })
    const now = await treeOf($, checkout)
    return evidenceText(run, now.ok ? { tree: now.value } : { why: `git: ${now.why}` })
  }
  // The grader judges the code and the evidence; the developer's own account is kept from it.
  if (kind === 'build' && agentId !== undefined && (await read($, agentsState)).find(a => a.id === agentId)?.role === 'grader') {
    return "The grader does not read the developer's account. Grade from the diff, the review and the QA results."
  }
  const found = latestParts(run, kind)
  if (found.length === 0) {
    const have = [...new Set(run.artifacts.map(a => a.kind))]
    return `No ${kind} in this run yet. It has: task${have.length > 0 ? `, ${have.join(', ')}` : ''}.`
  }
  // Several parts (build streams, a design check beside the code review) come back together, each under its own heading.
  const textRoom = Math.floor(80_000 / found.length)
  const dataRoom = Math.floor(20_000 / found.length)
  const pieces: string[] = []
  for (const a of found) {
    const text = await $.fs.read(a.path).catch(() => '')
    const data = await $.fs.read(a.path.replace(/\.md$/, '.json')).catch(() => '')
    pieces.push(
      [found.length > 1 ? `# ${artifactLabel(a)}\n\n` : '', text.slice(0, textRoom), data === '' ? '' : `\nStructured part:\n\`\`\`json\n${data.slice(0, dataRoom)}\n\`\`\``].join(''),
    )
  }
  return pieces.join('\n\n---\n\n')
}

export const register: Register = (on, options) => {
  const settings = readSettings(options)
  setClock(settings.timeZone, settings.timeLabel)

  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await $.tool.register({
      name: 'start_run',
      description:
        'Crew lead only (the main session, following the crew:run skill). Starts a crew run: names it, sets its size and phases, and creates its run folder outside the repo. Call once, before spawning crew agents.',
      inputSchema: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'A few words naming the task.' },
          size: { type: 'string', enum: ['S', 'M', 'L'], description: 'S: one role; M: build, check, grade; L: the full line-up.' },
          task: { type: 'string', description: "The user's request, word for word." },
          repo: { type: 'string', description: 'Repo and branch, e.g. "acme/shop-app @ fix/cart-total".' },
          checkout: { type: 'string', description: "Absolute path of the checkout the roles work in; default this session's folder." },
          base: { type: 'string', description: 'Leave out on a run that builds: the change is then measured from the code as it is now, committed or not. Give a git ref (the PR base branch, main) only when the run reviews or tests work that already exists, or continues work already under way in the checkout.' },
          phases: {
            type: 'array',
            description: "The run's phases in order; leave out for the size's default line-up.",
            items: { type: 'object', properties: { id: { type: 'string' }, label: { type: 'string' } }, required: ['id', 'label'] },
          },
        },
        required: ['title', 'size'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'set_phase',
      description:
        "Crew lead only. Moves a phase of the open run on the crew board: active when it starts, done, failed or skipped when it ends. The board times each phase from these moves.",
      inputSchema: {
        type: 'object',
        properties: {
          phase: { type: 'string', description: 'The phase id start_run listed.' },
          state: { type: 'string', enum: ['active', 'done', 'failed', 'skipped', 'pending'] },
          note: { type: 'string', description: 'A few words, shown on the board under the rail while the phase is active or failed.' },
        },
        required: ['phase', 'state'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'submit',
      description:
        "Crew roles: submit your deliverable to the run folder. kind is your role's artifact (brief, design, plan, build, review, qa, grade; the lead's report, which closes the run). " +
        'markdown is the whole deliverable; summary is 1-3 lines. Briefs add criteria, reviews add findings, QA adds results, the grader adds grade. ' +
        'A build and a grade record the tree id of the code themselves.',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: [...KINDS] },
          part: {
            type: 'string',
            description:
              'Only when the lead gave you one: a short name that keeps your submission apart from another agent\'s of the same kind in this round, e.g. "ios", "backend", "design". Without it, a second submission of a kind replaces the first.',
          },
          summary: { type: 'string' },
          markdown: { type: 'string' },
          goal: { type: 'string', description: 'brief: the goal, one sentence.' },
          constraints: { type: 'array', items: { type: 'string' }, description: 'brief: the Constraints list, one exact value each.' },
          criteria: {
            type: 'array',
            description: 'brief: the acceptance criteria.',
            items: {
              type: 'object',
              properties: { id: { type: 'string', description: 'C1, C2, …' }, text: { type: 'string' }, verify: { type: 'string', enum: ['test', 'build', 'device', 'review'] } },
              required: ['id', 'text', 'verify'],
            },
          },
          findings: {
            type: 'array',
            description: 'review: verified findings only; an empty list is a valid review.',
            items: {
              type: 'object',
              properties: {
                severity: { type: 'string', enum: ['blocker', 'major', 'minor', 'nit'] },
                title: { type: 'string' },
                file: { type: 'string' },
                line: { type: 'integer' },
                scenario: { type: 'string', description: 'These inputs or this state → this wrong result.' },
                fix: { type: 'string' },
                verified: { type: 'boolean' },
              },
              required: ['severity', 'title', 'scenario'],
            },
          },
          results: {
            type: 'array',
            description: 'qa: one result per criterion.',
            items: {
              type: 'object',
              properties: { id: { type: 'string' }, status: { type: 'string', enum: ['pass', 'fail', 'blocked'] }, evidence: { type: 'string' } },
              required: ['id', 'status', 'evidence'],
            },
          },
          grade: {
            type: 'object',
            description: 'grade: the verdict.',
            properties: {
              verdict: { type: 'string', enum: ['pass', 'fail'] },
              score: { type: 'integer', minimum: 0, maximum: 100 },
              criteria: {
                type: 'array',
                items: { type: 'object', properties: { id: { type: 'string' }, pass: { type: 'boolean' }, evidence: { type: 'string' } }, required: ['id', 'pass', 'evidence'] },
              },
              fixes: {
                type: 'array',
                description: 'When it fails: what must change, most important first.',
                items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string' }, file: { type: 'string' } }, required: ['title'] },
              },
            },
            required: ['verdict', 'score', 'criteria'],
          },
        },
        required: ['kind', 'summary', 'markdown'],
      },
      isDeferred: false,
    })
    await $.tool.register({
      name: 'read',
      description:
        "Crew roles: read the run's task or the latest artifact of a kind (brief, design, plan, build, review, qa, grade, report); where a kind has several parts, all of them. " +
        'The lead reads kind "status" for where the run stands: phases and their times, each agent, tokens and cost, criteria, findings and grades, ' +
        'and kind "evidence" for the criteria and what was seen as a Verification section for a pull request, with no word about the crew. ' +
        'Its first line says whether the code now is the graded code.',
      inputSchema: {
        type: 'object',
        properties: { kind: { type: 'string', enum: ['task', 'status', 'evidence', ...KINDS] } },
        required: ['kind'],
      },
      isDeferred: false,
    })
    await $.command.register({ name: 'crew-board', description: 'Show or hide the crew board: the run, every agent at work, tokens and cost' })
    // Durations step every 3 s; agent activity still redraws at once.
    $.clock.every(3_000, () => void tick($).catch(() => undefined))
    return started
  })

  on('command.run', { command: 'crew-board' }, async $ => {
    const isOpen = (await $.ui.panes().catch(() => [])).some(pane => pane.id === PANE)
    if (isOpen) {
      await $.ui.close({ id: PANE })
      return { text: 'Crew board closed.' }
    }
    return { text: (await openBoard($)) ? 'Crew board is open.' : 'The crew board opens as soon as the window has room for it.' }
  })

  // The crew's own tools, and what every subagent is doing: one hook, so the order between them never matters.
  on('tool.call', async ($, e, next) => {
    const input = e as unknown as Record<string, unknown>
    // The crew's own tools are registered at session start, so the typed list of tool names does not carry them.
    const tool: string = e.tool
    if (tool === `${TOOL}start_run`) {
      if (e.agentId !== undefined) return { result: 'Only the lead (the main session) starts a crew run.', isError: true }
      return { result: await startRunCall($, settings, input) }
    }
    if (tool === `${TOOL}set_phase`) {
      if (e.agentId !== undefined) return { result: 'Only the lead moves phases; submit your deliverable instead.', isError: true }
      return { result: await setPhaseCall($, input) }
    }
    if (tool === `${TOOL}submit`) {
      const done = await submitCall($, input, e.agentId)
      return done.isError ? { result: done.text, isError: true } : { result: done.text }
    }
    if (tool === `${TOOL}read`) return { result: await readCall($, input, e.agentId) }
    const agentId = e.agentId
    const activity = activityOf(e.tool, input)
    const at = await $.clock.now()
    if (agentId !== undefined) {
      await update($, agentsState, list => acted(list, agentId, activity, at)).catch(() => undefined)
    } else if (isRunOpen(await read($, runState))) {
      // The lead's own calls: counted, and the latest one shown on its card while no agent is running.
      await update($, runState, run => ({ ...run, lead: { ...run.lead, tools: (run.lead.tools ?? 0) + 1, lastAt: at, activity } })).catch(() => undefined)
    }
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    // The user's standing notes reach every crew role with its brief: a tracker reader's path, rules that hold in all their repos.
    // A resumed agent already has its brief and its place on the rail; the engine ignores a rewrite of a resume anyway.
    const isResume = e.resume !== undefined
    const isRole = e.subagentType.startsWith('crew:') && !isResume
    const at = await $.clock.now()
    const open = await read($, runState)
    // In an open run the role also gets the run's facts from the tool's own state, so it need not read the brief or
    // run git to learn them. Notes first, facts last: both are appended, the lead's brief stays on top.
    const notes = isRole && settings.notes !== '' ? `\n\n## Standing notes from the user (they hold for every crew run)\n\n${settings.notes}` : ''
    const facts = isRole && isRunOpen(open) ? `\n\n${factsText(open, e.subagentType.slice(5), at)}` : ''
    const started = await next(notes === '' && facts === '' ? e : { ...e, prompt: `${e.prompt}${notes}${facts}` })
    if (started.deny !== undefined || started.agentId === undefined) return started
    const id = started.agentId
    const roundNow = (await read($, runState)).round
    await update($, agentsState, list => spawned(list, { id, type: e.subagentType, description: e.description, model: started.model, at, round: roundNow }))
    const run = await read($, runState)
    if (isRunOpen(run) && e.subagentType.startsWith('crew:') && !isResume) await update($, runState, current => phaseForRole(current, e.subagentType.slice(5), at))
    await update($, nowState, () => at)
    return started
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    const usage = result.usage
    if (usage === null) return result
    const at = await $.clock.now()
    const model = usage.model || e.model
    const agentId = e.agentId
    if (agentId !== undefined) {
      await update($, agentsState, list => (list.some(a => a.id === agentId) ? stepped(list, agentId, model, usage, at) : list))
    } else if (isRunOpen(await read($, runState))) {
      await update($, runState, run => ({ ...run, lead: { ...spent(run.lead, model, usage), lastAt: at } }))
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    const agentId = e.agentId
    if (agentId !== undefined) {
      const at = await $.clock.now()
      const isOk = !e.isAborted && e.reason === 'answer'
      await update($, agentsState, list =>
        list.some(a => a.id === agentId) ? finished(list, agentId, { isOk, at, model: e.usage?.model, usage: e.usage, answer: e.answer }) : list,
      )
      await update($, nowState, () => at)
    }
    return done
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const view = await viewOf($)
    const elements = $.ui.resolve(e)
    if (e.surface !== 'terminal' && 'Svg' in elements) {
      const { Box, Button, Svg } = elements
      const board = boardDrawing(view)
      const scale = 1.15 // a little larger than the drawing's own 460 px, for the side panel
      // Drawn as an image, not an interactive frame: a frame reloads blank on every redraw, an image swaps in about a millisecond.
      // Its SMIL animations still run; hover titles don't show in an image.
      return (
        <Box flexDirection="column" gap={1}>
          <Svg source={board.svg} alt={boardAlt(view)} width={Math.round(board.width * scale)} height={Math.round(board.height * scale)} />
          {view.run.dir !== '' && (
            <Button key="folder" label="Open run folder" onPress={() => void $.process.run(['open', view.run.dir]).catch(() => undefined)} />
          )}
        </Box>
      )
    }
    const { Box, Text } = elements
    return (
      <Box flexDirection="column">
        {boardLines(view, e.props.bodyColumns).map((line, index) => (
          <Text key={`l${index}`} bold={line.tone === 'title'} dimColor={line.tone === 'dim'} color={TONE[line.tone]}>
            {line.text}
          </Text>
        ))}
      </Box>
    )
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const below = await next(e)
    if (e.props.hasSurvey) return below
    const view = await viewOf($)
    const line = bandLine(view)
    const key = isRunOpen(view.run) ? view.run.id : 'agents'
    if (line === null || (await read($, hiddenState)) === key) return below
    const { Box, Button, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        <Box flexDirection="row" flexWrap="wrap" gap={1}>
          <Text color="#A78BFA">◆</Text>
          <Text>{line}</Text>
          <Button key="board" label="Board" onPress={() => void openBoard($).catch(() => undefined)} />
          <Button key="hide" label="Hide" role="dismiss" onPress={() => void update($, hiddenState, () => key)} />
        </Box>
        {below}
      </Box>
    )
  })
}

export type { Run }
