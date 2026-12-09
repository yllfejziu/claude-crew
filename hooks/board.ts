// crew: the run's state, how events and submissions change it, and how the board draws it. No I/O here,
// so the tests call every function directly.

import type { AgentRun, Artifact, Criterion, Findings, Phase, PhaseState, Run, Size, Spend } from '../types'
import { figure, figureSymbols, type Pose } from './avatars'

export const ROLES = ['pm', 'designer', 'architect', 'developer', 'reviewer', 'qa', 'grader'] as const
export const KINDS = ['brief', 'design', 'plan', 'build', 'review', 'qa', 'grade', 'report'] as const
export type Kind = (typeof KINDS)[number]

export const NO_SPEND: Spend = { tokens: 0, costUsd: 0, steps: 0, model: '' }

export const EMPTY_RUN: Run = {
  id: '',
  title: '',
  size: 'M',
  task: '',
  repo: '',
  dir: '',
  startedAt: 0,
  endedAt: null,
  phases: [],
  round: 0,
  verdict: null,
  score: null,
  criteria: [],
  findings: { blocker: 0, major: 0, minor: 0, nit: 0 },
  fixes: [],
  artifacts: [],
  lead: NO_SPEND,
}

const MAX_AGENTS = 40

// ── The clock's zone ───────────────────────────────────────────────────────────────────────────────

/** The zone the board's times and run names are read in: undefined is the computer's own. */
let zone: string | undefined
let zoneLabel = ''

/**
 * Sets the zone from the mod's options: an IANA name, or '' for the computer's own zone. A name the runtime
 * does not know falls back to the computer's zone. The label is the word shown after a time ("Vienna"); the
 * zone's own name is never printed.
 */
export function setClock(timeZone: string, label: string): void {
  const name = timeZone.trim()
  zone = undefined
  if (name !== '') {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: name })
      zone = name
    } catch {
      zone = undefined
    }
  }
  zoneLabel = label.trim()
}

/** " Vienna" after a time when the mod has a label for its zone, else nothing. */
export const zoneSuffix = (): string => (zoneLabel === '' ? '' : ` ${zoneLabel}`)

/** "5 Nov 2026 at 10:38", with " (Vienna time)" when the zone has a label: for the files a run saves. */
export function fullStamp(at: number): string {
  const label = zoneLabel === '' ? '' : ` (${zoneLabel} time)`
  try {
    return `${new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(at))}${label}`
  } catch {
    return new Date(at).toISOString()
  }
}

/** A running agent with no tool call or step for this long is called quiet, then possibly stuck. */
export const QUIET_MS = 120_000
export const STUCK_MS = 300_000

// ── Words and numbers ──────────────────────────────────────────────────────────────────────────────

export const ROLE_LABEL: Record<string, string> = {
  lead: 'Lead',
  pm: 'PM',
  designer: 'Designer',
  architect: 'Architect',
  developer: 'Developer',
  reviewer: 'Reviewer',
  qa: 'QA',
  grader: 'Grader',
}

const SIZE_LABEL: Record<Size, string> = { S: 'Small run', M: 'Medium run', L: 'Feature run' }

export const clip = (text: string, max: number): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, Math.max(0, max - 1))}…` : one
}

export const tokensText = (n: number): string =>
  n >= 999_500 ? `${(n / 1e6).toFixed(n >= 9.95e6 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(Math.round(n))

export const costText = (usd: number): string =>
  usd >= 10 ? `$${usd.toFixed(1)}` : usd === 0 || usd >= 0.01 ? `$${usd.toFixed(2)}` : '<$0.01'

export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** How long ago, coarse: "now", "40s", "3m", "1h 05m". */
export function ageText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 5) return 'now'
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

/** "claude-opus-5-5" → "Opus 5.5". */
export function modelName(id: string): string {
  const m = /(fable|mythos|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2})(?!\d))?/i.exec(id)
  if (m === null) return id
  const family = (m[1] ?? '').toLowerCase()
  const name = family.charAt(0).toUpperCase() + family.slice(1)
  return m[3] === undefined ? `${name} ${m[2] ?? ''}` : `${name} ${m[2] ?? ''}.${m[3]}`
}

/** "crew:developer" → "developer"; any other type stays itself. */
export const roleOf = (type: string): string => /^crew:([a-z-]+)$/.exec(type)?.[1] ?? (type === '' ? 'agent' : type)

// ── Cost and tokens ────────────────────────────────────────────────────────────────────────────────

/**
 * USD per million tokens: input, output, cache read, cache write (one-hour entries, twice the input price).
 * Checked 2026-11-04 against Anthropic's model table (Opus 5.5 $4/$20, reads $0.20; Sonnet 5.5 $2/$10, reads $0.20;
 * Haiku 5.5 $0.10/$0.50 up to 100K-token prompts; Fable 5.1 $10/$50, reads $0.25).
 */
type Price = readonly [number, number, number, number]

const PRICES: readonly (readonly [RegExp, Price])[] = [
  [/(fable|mythos)-5-1/, [10, 50, 0.25, 20]],
  [/opus-5-5/, [4, 20, 0.2, 8]],
  [/sonnet-5-5/, [2, 10, 0.2, 4]],
  [/sonnet-5(?!-\d)/, [2, 10, 0.2, 4]],
  [/haiku-5-5/, [0.1, 0.5, 0.01, 0.2]],
  [/fable|mythos/, [10, 50, 1, 20]],
  [/opus/, [5, 25, 0.5, 10]],
  [/sonnet/, [3, 15, 0.3, 6]],
  [/haiku/, [1, 5, 0.1, 2]],
]

/** Haiku 5.5 bills a request whose prompt is over 100K tokens at these prices instead. */
const HAIKU_LONG: Price = [0.5, 2.5, 0.05, 1]

export type Usage = {
  input_tokens: number
  output_tokens: number
  cache_read_input_tokens: number
  cache_creation_input_tokens: number
}

export const tokensOf = (u: Usage): number =>
  (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)

/** What one request cost at API prices; an estimate (the engine's own figure is the session's). */
export function costOf(model: string, u: Usage): number {
  const id = model.toLowerCase()
  const prompt = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0)
  const isLongHaiku = /haiku-5-5/.test(id) && prompt > 100_000
  const [i, o, r, w] = isLongHaiku ? HAIKU_LONG : PRICES.find(([pattern]) => pattern.test(id))?.[1] ?? [4, 20, 0.2, 8]
  return ((u.input_tokens || 0) * i + (u.output_tokens || 0) * o + (u.cache_read_input_tokens || 0) * r + (u.cache_creation_input_tokens || 0) * w) / 1e6
}

type Counted = Pick<Spend, 'tokens' | 'inTokens' | 'outTokens' | 'cacheRead' | 'cacheWrite'>

/** The tokens of a loop in the three groups that matter: what it sent, what it wrote, what came from the cache. */
export type TokenSplit = { input: number; output: number; cached: number; total: number; isKnown: boolean }

export function splitOf(s: Counted): TokenSplit {
  const input = (s.inTokens ?? 0) + (s.cacheWrite ?? 0)
  const output = s.outTokens ?? 0
  const cached = s.cacheRead ?? 0
  // A run saved before the split existed has only the total, and one that was running when the plugin
  // updated has a split of just the steps since: only a split that adds up to the total is shown as one.
  return { input, output, cached, total: s.tokens, isKnown: s.tokens === 0 || input + output + cached === s.tokens }
}

export const addSplit = (a: TokenSplit, b: TokenSplit): TokenSplit => ({
  input: a.input + b.input,
  output: a.output + b.output,
  cached: a.cached + b.cached,
  total: a.total + b.total,
  isKnown: a.isKnown && b.isKnown,
})

/** "in 1.1M · out 190K · cache 15M": cache reads are listed apart because they are most of the count and cost a tenth. */
export const splitText = (sp: TokenSplit, cacheWord = 'cache'): string =>
  sp.isKnown ? `in ${tokensText(sp.input)} · out ${tokensText(sp.output)} · ${cacheWord} ${tokensText(sp.cached)}` : `${tokensText(sp.total)} total, split unknown`

export const spent = (spend: Spend, model: string, u: Usage): Spend => ({
  ...spend,
  tokens: spend.tokens + tokensOf(u),
  costUsd: spend.costUsd + costOf(model, u),
  steps: spend.steps + 1,
  model: model || spend.model,
  inTokens: (spend.inTokens ?? 0) + (u.input_tokens || 0),
  outTokens: (spend.outTokens ?? 0) + (u.output_tokens || 0),
  cacheRead: (spend.cacheRead ?? 0) + (u.cache_read_input_tokens || 0),
  cacheWrite: (spend.cacheWrite ?? 0) + (u.cache_creation_input_tokens || 0),
})

// ── Agents ─────────────────────────────────────────────────────────────────────────────────────────

export function spawned(
  list: readonly AgentRun[],
  agent: { id: string; type: string; description: string; model: string; at: number; round?: number },
): AgentRun[] {
  // An agent the engine wakes again (its own background command finished, or a message reached it) is raised as a
  // spawn under the id it already has. It is the same agent: its row keeps its start, tools, tokens and cost.
  if (list.some(a => a.id === agent.id)) {
    return list.map(a => (a.id === agent.id ? { ...a, status: 'running', endedAt: null, activity: 'Resumed', lastAt: agent.at } : a))
  }
  const row: AgentRun = {
    id: agent.id,
    role: roleOf(agent.type),
    type: agent.type,
    description: agent.description,
    model: agent.model,
    status: 'running',
    startedAt: agent.at,
    endedAt: null,
    tokens: 0,
    costUsd: 0,
    steps: 0,
    activity: 'Starting',
    isCrew: agent.type.startsWith('crew:'),
    tools: 0,
    lastAt: agent.at,
    round: agent.round ?? 0,
  }
  return [...list, row].slice(-MAX_AGENTS)
}

export function stepped(list: readonly AgentRun[], id: string, model: string, u: Usage, at?: number): AgentRun[] {
  return list.map(a => {
    if (a.id !== id) return a
    return { ...a, ...spent(a, model, u), ...(at === undefined ? {} : { lastAt: at }) }
  })
}

export const acted = (list: readonly AgentRun[], id: string, activity: string, at?: number): AgentRun[] =>
  list.map(a => (a.id === id && a.status === 'running' ? { ...a, activity, tools: (a.tools ?? 0) + 1, ...(at === undefined ? {} : { lastAt: at }) } : a))

/** The first line of an agent's final answer, without markdown dressing: what it reports having done. */
export function outcomeOf(answer: string): string {
  for (const raw of answer.split('\n')) {
    const line = raw
      .replace(/^[\s>#*\-•]+/, '')
      .replace(/[*_`]/g, '')
      .trim()
    if (line !== '') return clip(line, 220)
  }
  return ''
}

export function finished(
  list: readonly AgentRun[],
  id: string,
  outcome: { isOk: boolean; at: number; model?: string; usage?: Usage; answer?: string },
): AgentRun[] {
  return list.map(a => {
    if (a.id !== id) return a
    // A run whose steps went unseen still gets its turn's own sum.
    const spend = a.steps === 0 && outcome.usage !== undefined ? spent(NO_SPEND, outcome.model ?? a.model, outcome.usage) : null
    const said = outcomeOf(outcome.answer ?? '')
    return {
      ...a,
      ...(spend === null ? {} : spend),
      status: outcome.isOk ? 'done' : 'failed',
      endedAt: outcome.at,
      lastAt: outcome.at,
      activity: outcome.isOk ? 'Done' : 'Stopped',
      ...(said === '' ? {} : { outcome: said }),
    }
  })
}

/** Segments that only set the scene (cd, export, VAR=1) say nothing about what a command does. */
const SCENE = /^(?:cd|pushd|popd|export|set|source|unset|umask)\b|^\.\s|^:$|^[A-Za-z_][A-Za-z0-9_]*=\S*$/

/** "/Users/me/Desktop/Other/Deep/proj/src/app.ts" → "…/src/app.ts" (a command line is rarely about the full path). */
const shortPaths = (text: string): string =>
  text.replace(/(?<![\w.\-])(?:~\/|\/)[^\s"'`;|&<>()]*\/[^\s"'`;|&<>()]+/g, p => {
    const parts = p.split('/').filter(Boolean)
    return parts.length <= 2 ? p : `…/${parts.slice(-2).join('/')}`
  })

/** The meaningful part of a shell command: no leading `cd … &&`, no env assignments, long paths shortened. */
export function commandOf(raw: string): string {
  const segments = (line: string) =>
    line
      .split(/\s*(?:&&|;|\|\|)\s*/)
      .map(p => p.trim())
      .filter(p => p !== '')
  const lines = raw.split('\n').filter(l => l.trim() !== '' && !l.trim().startsWith('#'))
  // The first line that does something; a block that only sets the scene falls back to its first line.
  const line = lines.find(l => segments(l).some(p => !SCENE.test(p))) ?? lines[0] ?? ''
  const parts = segments(line)
  const kept = parts.filter(p => !SCENE.test(p))
  const body = (kept.length > 0 ? kept : parts).map(p => p.replace(/^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/, '')).join(' && ')
  return shortPaths(body).replace(/\s+/g, ' ').trim()
}

/** A tool call in a few words: what the agent is doing now. */
export function activityOf(tool: string, input: Record<string, unknown>): string {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  const base = (path: string) => path.split('/').filter(Boolean).pop() ?? path
  switch (tool) {
    case 'Bash':
      return `$ ${clip(commandOf(text('command')), 160)}`
    case 'Read':
      return `Read ${base(text('file_path'))}`
    case 'Edit':
    case 'MultiEdit':
      return `Edit ${base(text('file_path'))}`
    case 'Write':
      return `Write ${base(text('file_path'))}`
    case 'NotebookEdit':
      return `Edit ${base(text('notebook_path'))}`
    case 'Grep':
      return `Grep "${clip(text('pattern'), 40)}"${text('path') === '' ? '' : ` in ${base(text('path'))}`}`
    case 'Glob':
      return `Glob ${clip(text('pattern'), 40)}`
    case 'WebFetch':
      return `Fetch ${clip(text('url').replace(/^https?:\/\//, ''), 48)}`
    case 'WebSearch':
      return `Search "${clip(text('query'), 40)}"`
    case 'Agent':
    case 'Task':
      return `Agent: ${clip(text('description'), 40)}`
    case 'Skill':
      return `Skill ${text('skill')}`
    case 'ToolSearch':
      return 'Loading tools'
    case 'TodoWrite':
      return 'Updating its plan'
  }
  if (tool.startsWith('mcp__crew__')) {
    const name = tool.slice('mcp__crew__'.length)
    if (name === 'submit') return `Submitting the ${text('kind')}`
    if (name === 'read') return `Reading the ${text('kind')}`
    if (name === 'set_phase') return `Phase ${text('phase')} → ${text('state')}`
    return name.replace(/_/g, ' ')
  }
  if (tool.startsWith('mcp__')) return tool.split('__').slice(2).join(' ') || tool
  return tool
}

/** How long a running agent has been silent; 0 for one that is not running. */
export const quietMs = (a: AgentRun, now: number): number => (a.status === 'running' ? Math.max(0, now - (a.lastAt ?? a.startedAt)) : 0)

// ── The run ────────────────────────────────────────────────────────────────────────────────────────

const phase = (id: string, label: string): Phase => ({ id, label, state: 'pending', note: '' })

export function defaultPhases(size: Size): Phase[] {
  if (size === 'S') return [phase('work', 'Work'), phase('check', 'Check')]
  if (size === 'M') return [phase('build', 'Build'), phase('check', 'Review · QA'), phase('grade', 'Grade')]
  return [
    phase('brief', 'Brief'),
    phase('approve', 'Approve'),
    phase('design', 'Design · Plan'),
    phase('build', 'Build'),
    phase('check', 'Review · QA'),
    phase('grade', 'Grade'),
  ]
}

/** "20261104-1505-dark-mode-settings", stamped in the board's zone. */
export function runIdOf(title: string, at: number): string {
  let stamp: string
  try {
    stamp = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(at))
  } catch {
    stamp = new Date(at).toISOString().slice(0, 16)
  }
  const digits = stamp.replace(/\D/g, '')
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'run'
  return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${slug}`
}

export function startRun(
  input: { title: string; size: Size; task: string; repo: string; phases: { id: string; label: string }[] },
  at: number,
  dir: string,
  id: string,
): Run {
  const phases = input.phases.length > 0 ? input.phases.map(p => phase(p.id, p.label)) : defaultPhases(input.size)
  return { ...EMPTY_RUN, id, title: input.title, size: input.size, task: input.task, repo: input.repo, dir, startedAt: at, phases }
}

/** "fix 1" for a phase sent back in a fix round; nothing for a revisit in the first try (the PM redoing the brief, say). */
export const revisitText = (p: Phase): string => ((p.visits ?? 0) > 1 && (p.round ?? 0) >= 1 ? `fix ${p.round}` : '')

/** Time a phase has been worked on: earlier visits plus the one in progress. */
export const elapsedOf = (p: Phase, now: number): number => (p.ms ?? 0) + (p.state === 'active' && p.startedAt != null ? Math.max(0, now - p.startedAt) : 0)

/**
 * The phase in another state, with its clock kept: leaving "active" banks the visit's time, entering it starts a
 * visit. Without a time (`at`) only the state changes, so a lead or test that gives none just gets no timings.
 */
export function withState(p: Phase, state: PhaseState, at?: number, round?: number): Phase {
  if (p.state === state) return p
  const next: Phase = { ...p, state }
  if (at === undefined) return next
  if (p.state === 'active' && p.startedAt != null) {
    next.ms = (p.ms ?? 0) + Math.max(0, at - p.startedAt)
    next.startedAt = null
  }
  if (state === 'active') {
    next.startedAt = at
    next.visits = (p.visits ?? 0) + 1
    if (round !== undefined) next.round = round
    next.endedAt = null
  }
  if (state === 'done' || state === 'failed') next.endedAt = at
  return next
}

/** The run with one phase moved, or why it can't be. */
export function phaseSet(run: Run, id: string, state: PhaseState, note: string, at?: number): Run | string {
  if (!run.phases.some(p => p.id === id)) return `No phase "${id}" in this run; its phases are: ${run.phases.map(p => p.id).join(', ')}.`
  return { ...run, phases: run.phases.map(p => (p.id === id ? { ...withState(p, state, at, run.round), note } : p)) }
}

/** The phases each role works in, first match wins (an S run has only work and check). */
const PHASES_OF_ROLE: Record<string, readonly string[]> = {
  pm: ['brief', 'work'],
  designer: ['design', 'work'],
  architect: ['design', 'work'],
  developer: ['build', 'work'],
  reviewer: ['check', 'work'],
  qa: ['check', 'work'],
  grader: ['grade', 'check'],
}

/**
 * A safety net for a lead that forgets set_phase: a crew role starting makes its phase active, ends the active
 * ones before it, and sends the ones after it back to pending (a fix round goes back to build).
 */
export function phaseForRole(run: Run, role: string, at?: number): Run {
  // A designer who starts once the build is under way or done is the design check: it belongs to the check phase.
  const isDesignCheck = role === 'designer' && run.phases.some(p => p.id === 'build' && (p.state === 'active' || p.state === 'done'))
  const own = isDesignCheck ? ['check', 'work'] : (PHASES_OF_ROLE[role] ?? [])
  const target = own.map(id => run.phases.findIndex(p => p.id === id)).find(i => i >= 0)
  if (target === undefined) return run
  return {
    ...run,
    phases: run.phases.map((p, i): Phase => {
      if (i === target) return p.state === 'active' ? p : withState(p, 'active', at, run.round)
      if (i < target && p.state === 'active') return withState(p, 'done', at)
      // A phase a fix round sent back to pending and then skipped over (a review that was not run again) was done.
      if (i < target && p.state === 'pending' && (p.visits ?? 0) > 0) return withState(p, 'done', at)
      if (i > target && p.state !== 'pending' && p.state !== 'skipped') return withState(p, 'pending', at)
      return p
    }),
  }
}

/** Fix round in progress (1 after the first failed grade), 0 when none: the grade count is not the round number. */
export const fixRoundOf = (run: Run): number => (run.verdict === 'fail' && run.endedAt === null ? run.round : 0)

// ── Submissions ────────────────────────────────────────────────────────────────────────────────────

export type Submission = {
  kind: Kind
  /** '' unless several agents submit this kind in one round: "ios", "backend", "design". */
  part: string
  summary: string
  markdown: string
  criteria: { id: string; text: string; verify: string }[]
  /** brief: the goal in a sentence ('' when not given) and the Constraints list, one string each, word for word. */
  goal: string
  constraints: string[]
  findings: { severity: 'blocker' | 'major' | 'minor' | 'nit'; title: string; file: string; line: number | null; scenario: string; fix: string; verified: boolean }[]
  results: { id: string; status: 'pass' | 'fail' | 'blocked'; evidence: string }[]
  grade: { verdict: 'pass' | 'fail'; score: number; criteria: { id: string; pass: boolean; evidence: string }[]; fixes: { title: string; detail: string; file: string }[] } | null
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : [])

/** A part's name as a file name can carry it: "iOS app" → "ios-app"; anything else → ''. */
export const partOf = (value: unknown): string =>
  str(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '')

/** A tool call's loose arguments as a submission, or what is wrong with them (the agent reads it and retries). */
export function parseSubmission(input: Record<string, unknown>): Submission | string {
  const kind = str(input.kind)
  if (!(KINDS as readonly string[]).includes(kind)) return `kind must be one of: ${KINDS.join(', ')}.`
  const markdown = str(input.markdown).trim()
  if (markdown === '') return 'markdown is empty: put the whole deliverable in it.'
  const sub: Submission = {
    kind: kind as Kind,
    part: partOf(input.part),
    summary: clip(str(input.summary), 400),
    markdown,
    criteria: records(input.criteria).map(c => ({ id: str(c.id).trim(), text: str(c.text).trim(), verify: str(c.verify).trim() || 'test' })),
    goal: kind === 'brief' ? clip(str(input.goal), 400) : '',
    // A constraint is an exact value, so it is cut by length only: its own spacing stays.
    constraints:
      kind === 'brief' && Array.isArray(input.constraints)
        ? input.constraints
            .map(c => str(c).trim().slice(0, 400))
            .filter(c => c !== '')
            .slice(0, 20)
        : [],
    findings: records(input.findings).map(f => {
      const severity = str(f.severity)
      return {
        severity: severity === 'blocker' || severity === 'major' || severity === 'minor' ? severity : 'nit',
        title: str(f.title),
        file: str(f.file),
        line: typeof f.line === 'number' ? f.line : null,
        scenario: str(f.scenario),
        fix: str(f.fix),
        verified: f.verified !== false,
      }
    }),
    results: records(input.results).map(r => {
      const status = str(r.status)
      return { id: str(r.id).trim(), status: status === 'pass' || status === 'fail' ? status : 'blocked', evidence: str(r.evidence) }
    }),
    grade: null,
  }
  if (kind === 'brief' && (sub.criteria.length === 0 || sub.criteria.some(c => c.id === '' || c.text === ''))) {
    return 'A brief needs criteria: [{id: "C1", text, verify: test|build|device|review}], each with an id and a text.'
  }
  if (kind === 'qa' && (sub.results.length === 0 || sub.results.some(r => r.id === ''))) {
    return 'A QA submission needs results: [{id: "C1", status: pass|fail|blocked, evidence}], one per criterion.'
  }
  if (kind === 'grade') {
    const grade = isRecord(input.grade) ? input.grade : null
    const verdict = str(grade?.verdict)
    const score = typeof grade?.score === 'number' ? grade.score : NaN
    if (grade === null || (verdict !== 'pass' && verdict !== 'fail') || !(score >= 0 && score <= 100)) {
      return 'A grade needs grade: {verdict: pass|fail, score: 0-100, criteria: [{id, pass, evidence}], fixes: [{title, detail, file}]}.'
    }
    sub.grade = {
      verdict,
      score: Math.round(score),
      criteria: records(grade.criteria).map(c => ({ id: str(c.id).trim(), pass: c.pass === true, evidence: str(c.evidence) })),
      fixes: records(grade.fixes).map(f => ({ title: str(f.title), detail: str(f.detail), file: str(f.file) })),
    }
  }
  return sub
}

const isLooped = (kind: string): boolean => kind === 'build' || kind === 'review' || kind === 'qa' || kind === 'grade'

/**
 * Build, review, QA and grade repeat in a fix loop: from the second round on, their files carry the round. A part
 * ("ios", "design") keeps parallel submissions of one kind apart: "build-ios", "review-design-r2".
 */
export function artifactName(run: Run, kind: Kind, part = ''): string {
  const base = part === '' ? kind : `${kind}-${part}`
  const name = isLooped(kind) && run.round >= 1 ? `${base}-r${run.round + 1}` : base
  // The same kind and part again in one round (a re-check on a run without a grader) never overwrites the first file.
  const earlier = isLooped(kind) ? run.artifacts.filter(a => a.kind === kind && (a.part ?? '') === part && a.round === run.round).length : 0
  return earlier > 0 ? `${name}-${earlier + 1}` : name
}

/** The same name the file got, for the board: "Build", "Build · ios", "Build · fix 1", "QA". */
export function artifactLabel(a: Artifact): string {
  const kind = a.kind === 'qa' ? 'QA' : a.kind.charAt(0).toUpperCase() + a.kind.slice(1)
  const name = a.part === undefined || a.part === '' ? kind : `${kind} · ${a.part}`
  return isLooped(a.kind) && a.round >= 1 ? `${name} · fix ${a.round}` : name
}

/** The latest artifact of a kind for each part, oldest first: what a role reads, and what the review count sums. */
export function latestParts(run: Run, kind: string): Artifact[] {
  const byPart = new Map<string, Artifact>()
  for (const a of run.artifacts) {
    if (a.kind !== kind) continue
    const part = a.part ?? ''
    // Each part keeps its latest. Only builds change shape between rounds (streams first, then one developer on
    // the merged code): there a later round's whole build replaces the parts, and a part an earlier whole. Reviews
    // never do: the code review and the design check stand side by side until the same one runs again.
    if (kind === 'build') {
      for (const [key, held] of byPart) {
        if (held.round < a.round && (part === '' || key === '')) byPart.delete(key)
      }
    }
    byPart.delete(part)
    byPart.set(part, a)
  }
  return [...byPart.values()]
}

const NO_FINDINGS: Findings = { blocker: 0, major: 0, minor: 0, nit: 0 }

/** Open review findings: the latest review of every part, added up. */
export function findingsOf(run: Run): Findings {
  return latestParts(run, 'review').reduce((sum, a): Findings => {
    const f = a.findings ?? NO_FINDINGS
    return { blocker: sum.blocker + f.blocker, major: sum.major + f.major, minor: sum.minor + f.minor, nit: sum.nit + f.nit }
  }, NO_FINDINGS)
}

/** The structured part of a submission, saved beside its markdown. */
export function structuredOf(sub: Submission): unknown {
  if (sub.kind === 'brief') {
    return { criteria: sub.criteria, ...(sub.goal === '' ? {} : { goal: sub.goal }), ...(sub.constraints.length === 0 ? {} : { constraints: sub.constraints }) }
  }
  if (sub.kind === 'review') return { findings: sub.findings }
  if (sub.kind === 'qa') return { results: sub.results }
  if (sub.kind === 'grade') return sub.grade
  return null
}

export function submitted(run: Run, sub: Submission, artifact: Artifact): Run {
  let next: Run = { ...run, artifacts: [...run.artifacts, artifact] }
  if (sub.kind === 'brief') {
    next = {
      ...next,
      criteria: sub.criteria.map((c): Criterion => ({ ...c, qa: null, pass: null, evidence: '' })),
      goal: sub.goal === '' ? undefined : sub.goal,
      constraints: sub.constraints.length === 0 ? undefined : sub.constraints,
    }
  }
  if (sub.kind === 'qa') {
    next = {
      ...next,
      criteria: next.criteria.map(c => {
        const found = sub.results.find(r => r.id === c.id)
        return found === undefined ? c : { ...c, qa: found.status, evidence: c.pass === null ? found.evidence : c.evidence }
      }),
    }
  }
  if (sub.kind === 'review') {
    const count = (severity: string) => sub.findings.filter(f => f.verified && f.severity === severity).length
    const own: Findings = { blocker: count('blocker'), major: count('major'), minor: count('minor'), nit: count('nit') }
    // The count rides on the artifact, so a second part's review (a design check) adds to the code review's instead of replacing it.
    // A run saved before that has its count on the run alone: it belongs to that run's latest review.
    const lastReview = run.artifacts.map(a => a.kind).lastIndexOf('review')
    const isOld = lastReview >= 0 && !run.artifacts.some(a => a.kind === 'review' && a.findings !== undefined)
    const earlier = isOld ? run.artifacts.map((a, i) => (i === lastReview ? { ...a, findings: run.findings } : a)) : run.artifacts
    next = { ...next, artifacts: [...earlier, { ...artifact, findings: own }] }
    next = { ...next, findings: findingsOf(next) }
  }
  if (sub.kind === 'grade' && sub.grade !== null) {
    const grade = sub.grade
    const gradeState: PhaseState = grade.verdict === 'pass' ? 'done' : 'failed'
    next = {
      ...next,
      round: run.round + 1,
      verdict: grade.verdict,
      score: grade.score,
      grades: [...(run.grades ?? []), { round: run.round + 1, verdict: grade.verdict, score: grade.score, at: artifact.at }],
      fixes: grade.fixes.map(f => f.title).filter(Boolean),
      criteria: next.criteria.map(c => {
        const found = grade.criteria.find(g => g.id === c.id)
        return found === undefined ? c : { ...c, pass: found.pass, evidence: found.evidence || c.evidence }
      }),
      phases: next.phases.map(p => (p.id === 'grade' ? withState(p, gradeState, artifact.at) : p.state === 'active' ? withState(p, 'done', artifact.at) : p)),
    }
  }
  if (sub.kind === 'report') {
    next = { ...next, endedAt: artifact.at, phases: next.phases.map(p => (p.state === 'active' ? withState(p, 'done', artifact.at) : p)) }
  }
  return next
}

/** The latest artifact of a kind. */
export const latest = (run: Run, kind: string): Artifact | undefined => [...run.artifacts].reverse().find(a => a.kind === kind)

/** A tree id as people read it: its first 12 characters. */
export const shortId = (id: string): string => id.slice(0, 12)

/**
 * Whether the newest build recorded no tree and nothing after it did: a stream's build, or a build whose git step
 * failed. The code has moved on since the last tree the run knows, so that tree and the change file written for
 * it are not the code as it is.
 */
export function isTreeUnknown(run: Run): boolean {
  for (let i = run.artifacts.length - 1; i >= 0; i--) {
    const a = run.artifacts[i]
    if (a?.tree !== undefined && a.tree !== '') return false
    if (a?.kind === 'build') return true
  }
  return false
}

/**
 * The newest tree id the run recorded and what recorded it: a build, a grade, or the run's start. Null when the
 * run recorded none, and when a build newer than every recorded tree has none (isTreeUnknown): an older tree is
 * never given as the latest.
 */
export function latestTree(run: Run): { tree: string; from: string } | null {
  if (isTreeUnknown(run)) return null
  for (let i = run.artifacts.length - 1; i >= 0; i--) {
    const a = run.artifacts[i]
    if (a?.tree !== undefined && a.tree !== '') return { tree: a.tree, from: a.kind }
  }
  const start = run.git?.startTree
  return start === undefined || start === '' ? null : { tree: start, from: 'start' }
}

/**
 * Whether a brief's markdown has a Constraints section: a heading, a bold label or a plain "Constraints:" line.
 * The roles get the constraints from the submit's `constraints` field alone, so a list that is only written here
 * reaches nobody who does not read the brief.
 */
export const hasConstraintsSection = (markdown: string): boolean => /^[ \t]{0,3}(?:#{1,6}[ \t]*(?:\d+[.)][ \t]*)?Constraints\b|(?:[-*][ \t]+)?(?:\*\*|__)Constraints\b|Constraints[ \t]*:)/im.test(markdown)

/** The tree id of the code the latest grade judged; undefined when that grade recorded none. */
export const gradedTree = (run: Run): string | undefined => latest(run, 'grade')?.tree || undefined

// ── What the board shows ───────────────────────────────────────────────────────────────────────────

export type View = { run: Run; agents: readonly AgentRun[]; now: number }

export const isRunOpen = (run: Run): boolean => run.id !== '' && run.endedAt === null

/**
 * What a run with a build still owes before its report: a check that was left out without anyone saying so.
 * Empty when the report may close the run. A phase the lead marked skipped owes nothing: that is a decision the
 * board shows, with its note. Runs that only review or test have no build and owe nothing. Whether the graded
 * code is the built code is told by tree id when the latest build and the latest grade both recorded one, and by
 * their times otherwise (runs saved before tree ids existed, or a submit where git could not be read).
 */
export function reportDebts(run: Run): string[] {
  const builds = run.artifacts.filter(a => a.kind === 'build')
  if (builds.length === 0) return []
  const lastBuild = Math.max(...builds.map(a => a.at))
  const owes = (id: string): boolean => run.phases.some(p => p.id === id && p.state !== 'skipped')
  const debts: string[] = []
  if (owes('check') && !run.artifacts.some(a => a.kind === 'review' || a.kind === 'qa')) {
    debts.push('The build has no review and no QA result.')
  }
  if (owes('grade')) {
    const lastGrade = (run.grades ?? []).at(-1)
    if (lastGrade === undefined) debts.push('The build was never graded.')
    else {
      const built = builds.reduce((a, b) => (b.at >= a.at ? b : a)).tree
      const graded = gradedTree(run)
      if (built !== undefined && built !== '' && graded !== undefined) {
        // Which of the two came last says what happened, and so what clears the debt. By their order in the run,
        // not their times: two submits can share a second.
        const isBuildLast = run.artifacts.findLastIndex(a => a.kind === 'build') > run.artifacts.findLastIndex(a => a.kind === 'grade')
        if (built !== graded && isBuildLast) {
          debts.push(`The code changed after the last grade (graded tree ${shortId(graded)}, latest build ${shortId(built)}), and that code was not graded again.`)
        } else if (built !== graded) {
          debts.push(`The code was graded on tree ${shortId(graded)}, but the latest build is tree ${shortId(built)}: the code changed between the two. Submit a build for the code as it is, or grade again.`)
        }
      } else if (lastGrade.at < lastBuild) debts.push('A build was submitted after the last grade, and that code was not graded again.')
    }
  }
  return debts
}

const HOW_CHECKED: Record<string, string> = { test: 'test', build: 'build', device: 'on a device', review: 'by reading the code' }

/**
 * The run's checks as a section for a pull request: each criterion, how it was checked and what was seen.
 * It names no tool, agent, model or score, so it reads as the author's own check list in any repo.
 *
 * With `now` (the tree id of the code as it is, or why it could not be taken) the text starts with one line that
 * says whether that code is the code that was graded. The line names no path; the section starts after it.
 */
export function evidenceText(run: Run, now?: { tree?: string; why?: string }): string {
  if (now === undefined) return checksText(run)
  const graded = gradedTree(run)
  const tree = now.tree
  const line =
    tree !== undefined && tree !== '' && graded !== undefined
      ? tree === graded
        ? `Code: the code as it is now (tree ${shortId(tree)}) is the code that was graded.`
        : `Code: changed since the grade (graded tree ${shortId(graded)}, now ${shortId(tree)}). Grade the change before it ships.`
      : `Code: cannot tell whether this is the graded code (${tree === undefined || tree === '' ? now.why || 'this run recorded no checkout' : 'no grade recorded a tree'}).`
  return `${line}\n\n${checksText(run)}`
}

function checksText(run: Run): string {
  if (run.criteria.length === 0) return 'This run has no acceptance criteria, so there is no check record.'
  const one = (text: string): string => clip(text.replace(/\s+/g, ' ').trim(), 220)
  const lines = run.criteria.map(c => {
    const ok = c.pass === true || (c.pass === null && c.qa === 'pass')
    const failed = c.pass === false || (c.pass === null && c.qa === 'fail')
    const state = ok ? '' : failed ? ' **Not met.**' : c.qa === 'blocked' ? ' **Could not be checked here.**' : ' **Not checked.**'
    const seen = c.evidence.trim() === '' ? '' : ` ${one(c.evidence)}`
    return `- [${ok ? 'x' : ' '}] ${one(c.text)} (${HOW_CHECKED[c.verify] ?? c.verify}).${state}${seen}`
  })
  return ['## Verification', '', ...lines].join('\n')
}

/**
 * The most characters the run facts add to a role's prompt, for a brief of up to 40 criteria and paths of ordinary
 * length. Past 40 criteria every one still keeps its line, at about 45 characters each.
 */
export const FACTS_MAX = 4_000

/** The least of a criterion's text the facts keep: enough to tell it from its neighbours. Its id is never cut. */
const FACT_FLOOR = 24

/**
 * The run's facts as one block for a role's prompt, built from state alone: goal, criteria, constraints, checkout,
 * diff base, change file, latest tree, round and, in a fix round, the grader's fixes. Lines with nothing to say are
 * left out. The criteria share the room the rest leaves: long ones are clipped, none is dropped, and when they
 * would fall under their floor the constraints and fixes give room first. Nothing here comes from a build's summary
 * or markdown (only its tree id), so the grader's block cannot carry the developer's account.
 */
export function factsText(run: Run, role: string, now: number): string {
  const fix = fixRoundOf(run)
  const git = run.git
  const tree = latestTree(run)
  const stale = (file: { to: string }): string => (tree !== null && file.to !== tree.tree ? ' · older than the latest tree' : '')
  const kinds = [...new Set(run.artifacts.map(a => a.kind))].filter(k => k !== 'report' && !(role === 'grader' && k === 'build'))
  const round = fix > 0 ? `fix round ${fix}` : run.round === 0 ? 'first try' : `after grade ${run.round} (${run.verdict ?? 'no verdict'})`
  const head = [
    '## Run facts (from the crew tool)',
    '',
    `Current as of ${fullStamp(now)}. They replace reading the brief or running git for these facts.`,
    `Run: ${clip(run.title, 80)} · ${round}`,
    `Goal: ${run.goal !== undefined && run.goal !== '' ? clip(run.goal, 240) : `the request: ${clip(run.task, 240) || '(not given)'}`}`,
  ]
  if (git !== undefined && git.checkout !== '') head.push(`Checkout: ${git.checkout}${git.base === '' ? '' : ` · diff base ${shortId(git.base)} (${git.baseFrom})`}`)
  // When the latest build recorded no tree, the files written for an older tree are not named: a role would read
  // code that is no longer the change.
  const isUnknown = isTreeUnknown(run)
  const change = isUnknown ? undefined : git?.change
  if (change !== undefined) head.push(`Change file: ${change.path} (base ${shortId(change.from)} → tree ${shortId(change.to)}${stale(change)})`)
  if (git?.fix !== undefined && fix > 0 && !isUnknown) head.push(`Fix file: ${git.fix.path} (graded tree ${shortId(git.fix.from)} → tree ${shortId(git.fix.to)}${stale(git.fix)})`)
  if (tree !== null) head.push(`Latest tree: ${tree.tree} (${tree.from})`)
  else if (isUnknown) head.push('Latest tree: not recorded for the latest build, so no change file is named here: use the diff command your brief gives.')
  // The start's git problem is told only while something is still missing because of it, and by what is missing now.
  else if (git?.problem !== undefined && git.problem !== '') head.push(`Git: ${clip(git.problem, 200)}. No tree id or change file was recorded: use the diff command your brief gives.`)
  if (tree !== null && change === undefined && git?.problem !== undefined && git.problem !== '') head.push(`Git: ${clip(git.problem, 200)}. No change file was recorded: use the diff command your brief gives.`)
  head.push(`Read with mcp__crew__read when you need more: ${kinds.length > 0 ? kinds.join(', ') : 'nothing submitted yet'}`)

  const constraints = (run.constraints ?? []).map(c => c.replace(/\s*\n\s*/g, ' '))
  const fixes = fix > 0 ? run.fixes.slice(0, 10) : []
  /** The constraints and the fixes, each inside a budget of characters shared by its lines. */
  const rest = (constraintRoom: number, fixRoom: number): string[] => {
    const sections: string[] = []
    if (constraints.length > 0) {
      const per = Math.min(300, Math.max(20, Math.floor(constraintRoom / constraints.length) - 3))
      const isCut = constraints.some(c => c.length > per)
      // A constraint is an exact value: it is cut by length only, and the block says when one was.
      const lines = constraints.map(c => `- ${c.length > per ? `${c.slice(0, per - 1)}…` : c}`)
      sections.push(['Constraints (word for word):', ...lines, ...(isCut ? ['(Lines ending in … are cut here: read the brief for them in full.)'] : [])].join('\n'))
    }
    if (fixes.length > 0) {
      const per = Math.min(200, Math.max(30, Math.floor(fixRoom / fixes.length) - 3))
      const more = run.fixes.length - fixes.length
      sections.push([`Grader's fixes, round ${fix}:`, ...fixes.map(f => `- ${clip(f, per)}`), ...(more > 0 ? [`- (+${more} more: read the grade)`] : [])].join('\n'))
    }
    return sections
  }

  const title = 'Criteria (id [how checked] text):'
  const prefixes = run.criteria.map(c => `- ${clip(c.id, 10)} [${clip(c.verify, 10)}] `)
  const fixed = head.join('\n').length + title.length + 2 + prefixes.reduce((n, prefix) => n + prefix.length + 1, 0)
  const roomFor = (sections: readonly string[]): number => Math.floor((FACTS_MAX - fixed - sections.reduce((n, part) => n + part.length + 2, 0)) / Math.max(1, run.criteria.length))
  let sections = rest(1_200, 800)
  if (roomFor(sections) < FACT_FLOOR) sections = rest(500, 300)
  const per = Math.max(FACT_FLOOR, roomFor(sections))
  const criteria = run.criteria.length === 0 ? 'Criteria: none in this run yet (no brief was submitted).' : [title, ...run.criteria.map((c, i) => `${prefixes[i] ?? '- '}${clip(c.text, per)}`)].join('\n')
  return [head.join('\n'), criteria, ...sections].join('\n\n')
}

/** The agents to draw: this run's, or the session's latest when no run is open, the lead first. */
export function rowsOf(view: View): AgentRun[] {
  const { run } = view
  const own = run.id === '' ? view.agents.slice(-10) : view.agents.filter(a => a.startedAt >= run.startedAt)
  if (run.id === '') return [...own]
  const active = run.phases.find(p => p.state === 'active')
  const fix = fixRoundOf(run)
  const waiting = [...new Set(own.filter(a => a.status === 'running').map(a => ROLE_LABEL[a.role] ?? a.role))]
  const phaseText = active === undefined ? 'Coordinating the run' : `Coordinating · ${active.label}${fix > 0 ? ` · fix round ${fix}` : ''}`
  const activity =
    run.endedAt !== null ? 'Reported' : waiting.length > 0 ? `Waiting on ${waiting.join(', ')}` : run.lead.activity !== undefined && run.lead.activity !== '' ? run.lead.activity : 'Between steps'
  const lead: AgentRun = {
    id: 'lead',
    role: 'lead',
    type: 'lead',
    description: phaseText,
    model: run.lead.model,
    status: run.endedAt === null ? 'running' : 'done',
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    tokens: run.lead.tokens,
    costUsd: run.lead.costUsd,
    steps: run.lead.steps,
    inTokens: run.lead.inTokens,
    outTokens: run.lead.outTokens,
    cacheRead: run.lead.cacheRead,
    cacheWrite: run.lead.cacheWrite,
    tools: run.lead.tools,
    lastAt: run.lead.lastAt,
    activity,
    isCrew: true,
  }
  return [lead, ...own]
}

export type Totals = {
  costUsd: number
  tokens: number
  running: number
  done: number
  failed: number
  split: TokenSplit
  leadCostUsd: number
  agentCostUsd: number
}

export function totals(view: View): Totals {
  const rows = rowsOf(view)
  const agents = rows.filter(a => a.id !== 'lead')
  const sum = (list: readonly AgentRun[], pick: (a: AgentRun) => number) => list.reduce((acc, a) => acc + pick(a), 0)
  const split = rows.map(splitOf).reduce(addSplit, { input: 0, output: 0, cached: 0, total: 0, isKnown: true })
  return {
    costUsd: sum(rows, a => a.costUsd),
    tokens: sum(rows, a => a.tokens),
    running: agents.filter(a => a.status === 'running').length,
    done: agents.filter(a => a.status === 'done').length,
    failed: agents.filter(a => a.status === 'failed').length,
    split,
    leadCostUsd: sum(rows.filter(a => a.id === 'lead'), a => a.costUsd),
    agentCostUsd: sum(agents, a => a.costUsd),
  }
}

/** Cost by role (a role's fix rounds count together), biggest first. */
export function roleCosts(view: View): { role: string; costUsd: number; share: number }[] {
  const rows = rowsOf(view)
  const total = rows.reduce((sum, a) => sum + a.costUsd, 0)
  const by = new Map<string, number>()
  for (const a of rows) by.set(a.role, (by.get(a.role) ?? 0) + a.costUsd)
  return [...by]
    .filter(([, costUsd]) => costUsd > 0)
    .map(([role, costUsd]) => ({ role, costUsd, share: total === 0 ? 0 : costUsd / total }))
    .sort((a, b) => b.costUsd - a.costUsd)
}

/** Phases finished out of the phases that will run (skipped ones are not counted either way). */
export function phaseCount(run: Run): { done: number; total: number } {
  const live = run.phases.filter(p => p.state !== 'skipped')
  return { done: live.filter(p => p.state === 'done').length, total: live.length }
}

/** Share of the rail behind us: finished phases of those that will run. */
export const progressOf = (run: Run): number => {
  const { done, total } = phaseCount(run)
  return total === 0 ? 0 : done / total
}

/** About how much of a run's time each phase takes; a phase not listed counts 15. Used only to scale an estimate. */
const PHASE_WEIGHT: Record<string, number> = { brief: 10, approve: 4, design: 14, build: 40, check: 20, grade: 12, work: 75 }
const weightOf = (p: Phase): number => PHASE_WEIGHT[p.id] ?? 15

/** A phase must have been worked on this long before its duration counts as a measurement. */
const MIN_PHASE_MS = 20_000

export type Estimate = {
  /** 1-based number of the phase in progress (or next), out of `total`, skipped ones left out. */
  step: number
  total: number
  /** The phase in progress, or the next one when none is. */
  label: string
  isActive: boolean
  /** Every phase that will run is done: only the report is left. */
  isAllDone: boolean
  /** Phases still to come after this one. */
  after: number
  /** Phases finished. */
  done: number
  /** Likely time still to go, or null until a finished phase gives a basis. */
  leftMs: number | null
  /** The range around it: a guess scaled from the phases already measured. */
  lowMs: number | null
  highMs: number | null
  /** How many measured phases the guess rests on. */
  basis: number
}

/**
 * How far the run is and how long it may still need. The time estimate rests only on phases that really finished
 * (their measured time scales the phases still to come); with none, it is null rather than a made-up number. The
 * approval gate is left out: it waits on a person.
 */
export function estimateOf(run: Run, now: number): Estimate {
  const live = run.phases.filter(p => p.state !== 'skipped')
  const total = live.length
  const done = live.filter(p => p.state === 'done').length
  const at = live.findIndex(p => p.state === 'active')
  const waiting = live.findIndex(p => p.state === 'pending' || p.state === 'failed')
  const isAllDone = at < 0 && waiting < 0 && total > 0
  const current = at >= 0 ? at : waiting >= 0 ? waiting : Math.max(0, total - 1)

  let msSum = 0
  let weightSum = 0
  let basis = 0
  const timed = live.filter(p => p.id !== 'approve')
  for (const p of timed) {
    if (p.state !== 'active' && (p.ms ?? 0) >= MIN_PHASE_MS) {
      msSum += p.ms ?? 0
      weightSum += weightOf(p)
      basis += 1
    }
  }
  let leftMs: number | null = null
  if (run.endedAt === null && basis > 0 && weightSum > 0 && now - run.startedAt >= 60_000) {
    const rate = msSum / weightSum
    let left = 0
    for (const p of timed) {
      if (p.state === 'done' || p.state === 'failed') continue
      const prior = p.ms ?? 0
      const expected = prior >= MIN_PHASE_MS ? prior : weightOf(p) * rate
      if (p.state === 'active') {
        const visit = p.startedAt != null ? Math.max(0, now - p.startedAt) : 0
        left += Math.max(expected - visit, expected * 0.15)
      } else left += expected
    }
    leftMs = left > 0 ? left : null
  }
  return {
    step: Math.min(current + 1, Math.max(total, 1)),
    total,
    label: live[current]?.label ?? 'Starting',
    isActive: at >= 0,
    isAllDone,
    after: Math.max(0, total - current - 1),
    done,
    leftMs,
    lowMs: leftMs === null ? null : leftMs * 0.7,
    highMs: leftMs === null ? null : leftMs * 1.6,
    basis,
  }
}

/** The wall clock in the board's zone, "21:34". */
export const clockText = (at: number): string => {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(at))
  } catch {
    return new Date(at).toISOString().slice(11, 16)
  }
}

const dayKey = (at: number): string => {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(new Date(at))
  } catch {
    return new Date(at).toISOString().slice(0, 10)
  }
}

/** "21:34", or "10 Nov, 21:34" when it is not today. */
export function stampText(at: number, now: number): string {
  if (dayKey(at) === dayKey(now)) return clockText(at)
  try {
    return `${new Intl.DateTimeFormat('en-GB', { timeZone: zone, day: 'numeric', month: 'short' }).format(new Date(at))}, ${clockText(at)}`
  } catch {
    return new Date(at).toISOString().slice(0, 16)
  }
}

const nearest = (min: number): number => (min >= 20 ? Math.round(min / 5) * 5 : Math.max(1, Math.round(min)))

/** "25–55 min", "1.2–2.6 h"; one number when the range collapses. */
export function rangeText(lowMs: number, highMs: number): string {
  const lo = nearest(lowMs / 60_000)
  const hi = nearest(highMs / 60_000)
  if (hi >= 120) {
    const a = (lo / 60).toFixed(1)
    const b = (hi / 60).toFixed(1)
    return a === b ? `~${a} h` : `${a}–${b} h`
  }
  return lo === hi ? `~${lo} min` : `${lo}–${hi} min`
}

/** The estimate as a sentence, honest about its basis; says why when there is none yet. */
export function etaText(e: Estimate, now: number): string {
  if (e.leftMs === null || e.lowMs === null || e.highMs === null) {
    return e.isAllDone ? 'Everything is done; the report is next.' : e.basis === 0 ? 'No estimate yet: it appears once a phase has finished.' : 'No estimate right now.'
  }
  const phases = `${e.basis} finished phase${e.basis === 1 ? '' : 's'}`
  return `Estimate: ${rangeText(e.lowMs, e.highMs)} left, done ≈${clockText(now + e.lowMs)}–${clockText(now + e.highMs)}${zoneSuffix()} · from ${phases}`
}

/** "Step 2 of 3 · Review · QA · fix round 1". */
export function whereText(run: Run, e: Estimate): string {
  const fix = fixRoundOf(run)
  const fixText = fix > 0 ? ` · fix round ${fix}` : ''
  if (e.isAllDone) return `All ${e.total} phases done · report next`
  return `Step ${e.step} of ${e.total} · ${e.label}${e.isActive ? '' : ' next'}${fixText}`
}

const bar = (share: number, cells = 6): string => {
  const full = Math.max(0, Math.min(cells, Math.round(share * cells)))
  return '▰'.repeat(full) + '▱'.repeat(cells - full)
}

/** The band's line, or null when there is nothing to show. */
export function bandLine(view: View): string | null {
  const t = totals(view)
  const { run, now } = view
  if (isRunOpen(run)) {
    const e = estimateOf(run, now)
    const count = phaseCount(run)
    const parts = [`Crew · ${clip(run.title, 36)}`, `${e.isAllDone ? 'Report' : e.label} ${bar(progressOf(run), Math.min(8, Math.max(1, run.phases.length)))} ${count.done}/${count.total}`]
    const fix = fixRoundOf(run)
    if (fix > 0) parts.push(`fix round ${fix}${run.score === null ? '' : ` (last grade ${run.score})`}`)
    if (t.running > 0) parts.push(`${t.running} working`)
    const quiet = rowsOf(view)
      .filter(a => a.id !== 'lead')
      .reduce((most, a) => Math.max(most, quietMs(a, now)), 0)
    if (quiet >= STUCK_MS) parts.push(`⚠ quiet ${ageText(quiet)}`)
    parts.push(durationText(now - run.startedAt))
    parts.push(`≈${costText(t.costUsd)}`)
    return parts.join(' · ')
  }
  if (t.running === 0) return null
  return `${t.running} agent${t.running === 1 ? '' : 's'} working · ${t.split.isKnown ? `${tokensText(t.split.input + t.split.output)} tokens in/out` : `${tokensText(t.tokens)} tokens`} · ≈${costText(t.costUsd)}`
}

// ── Text measuring and wrapping ────────────────────────────────────────────────────────────────────

type Face = { mono?: boolean; bold?: boolean }

const glyphWidth = (ch: string): number => {
  if ("il.,:;'|!`".includes(ch)) return 0.26
  if ('fjrtI()[]{}/\\-"'.includes(ch)) return 0.36
  if ('mw'.includes(ch)) return 0.82
  if ('MW@%'.includes(ch)) return 0.92
  if (/[A-Z]/.test(ch)) return 0.66
  if (/[a-z]/.test(ch)) return 0.53
  if (/\d/.test(ch)) return 0.58
  if (/\s/.test(ch)) return 0.27
  return 0.6
}

/** About how wide a line of the sans (or mono) face is; errs a little wide so a line is cut early, never late. */
export function widthOf(text: string, size: number, face: Face = {}): number {
  if (face.mono === true) return [...text].length * size * 0.6
  let w = 0
  for (const ch of text) w += size * glyphWidth(ch)
  return face.bold === true ? w * 1.06 : w
}

/** The longest start of `text` that, with an ellipsis, fits `maxPx`. */
function ellipsize(text: string, size: number, maxPx: number, face: Face): string {
  const chars = [...text.trimEnd()]
  const dots = widthOf('…', size, face)
  // One pass: widths add up, so the cut is where the running sum (plus the ellipsis) stops fitting.
  let used = 0
  let n = 0
  while (n < chars.length) {
    const w = widthOf(chars[n] ?? '', size, face)
    if (used + w + dots > maxPx) break
    used += w
    n += 1
  }
  return `${chars.slice(0, n).join('').trimEnd()}…`
}

/** Greedy word wrap by measured width; past `maxLines` the last line ends in an ellipsis. */
export function wrapPx(text: string, size: number, maxPx: number, maxLines: number, face: Face = {}): string[] {
  // Text past what `maxLines` of the narrowest glyphs could hold is never shown: cut it before measuring anything.
  const most = Math.ceil((maxLines * Math.max(maxPx, 1)) / (size * 0.26)) + 20
  const words = (text.length > most * 2 ? text.slice(0, most * 2) : text).replace(/\s+/g, ' ').trim().slice(0, most).split(' ').filter(Boolean)
  const lines: string[] = []
  let cur = ''
  for (const word of words) {
    const joined = cur === '' ? word : `${cur} ${word}`
    if (widthOf(joined, size, face) <= maxPx) {
      cur = joined
      continue
    }
    if (cur !== '') lines.push(cur)
    cur = ''
    let rest = word
    // A single word wider than the line is broken where it runs out.
    while (widthOf(rest, size, face) > maxPx) {
      const chars = [...rest]
      // A single character is as small as it gets: it stays, even if it is wider than the line.
      if (chars.length <= 1) break
      let used = 0
      let k = 0
      while (k < chars.length) {
        const w = widthOf(chars[k] ?? '', size, face)
        if (k >= 1 && used + w > maxPx) break
        used += w
        k += 1
      }
      lines.push(chars.slice(0, k).join(''))
      rest = chars.slice(k).join('')
    }
    cur = rest
  }
  if (cur !== '') lines.push(cur)
  if (lines.length <= maxLines) return lines
  const kept = lines.slice(0, maxLines - 1)
  const tail = lines.slice(maxLines - 1).join(' ')
  return [...kept, widthOf(tail, size, face) <= maxPx ? tail : ellipsize(tail, size, maxPx, face)]
}

/** One line no wider than `maxPx`, with an ellipsis if cut. */
export const fitPx = (text: string, size: number, maxPx: number, face: Face = {}): string => {
  const one = text.replace(/\s+/g, ' ').trim()
  return widthOf(one, size, face) <= maxPx ? one : ellipsize(one, size, maxPx, face)
}

/** Wrap for a terminal: columns, not pixels. */
export const wrapCols = (text: string, cols: number, maxLines = 99): string[] => wrapPx(text, 10, cols * 6, maxLines, { mono: true })

// ── The board, drawn as SVG for the desktop ─────────────────────────────────────────────────────────

export const ROLE_COLOR: Record<string, string> = {
  lead: '#94A3B8',
  pm: '#6E8BFF',
  designer: '#F472B6',
  architect: '#2DD4BF',
  developer: '#22C55E',
  reviewer: '#F59E0B',
  qa: '#A78BFA',
  grader: '#EAB308',
  agent: '#60A5FA',
}

const W = 460
const PAD = 22

const esc = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A negative begin, so an animation picks up where the last drawing left it rather than restarting. */
const since = (now: number, durationMs: number): string => `-${((now % durationMs) / 1000).toFixed(2)}s`

const STYLE = [
  'text{font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,"Segoe UI",sans-serif}',
  '.mono{font-family:ui-monospace,"SF Mono",Menlo,Consolas,monospace}',
  '.bg{fill:#ffffff}.card{fill:#f5f7fb;stroke:#e3e8f0}.fg{fill:#0f172a}.dim{fill:#64748b}.faint{fill:#94a3b8}',
  '.track{stroke:#e3e8f0}.pend{fill:#ffffff;stroke:#cbd5e1}.chip{fill:#e9eef7}.ok{fill:#16a34a}.bad{fill:#dc2626}',
  '.okS{stroke:#16a34a}.badS{stroke:#dc2626}.wait{fill:#b45309}.waitS{stroke:#b45309}',
  '.stage{fill:#f5f3ff}.floor{fill:#ede9fe}.bubble{fill:#ffffff;stroke:#ddd6fe}.bubbleF{fill:#ffffff}',
  '@media (prefers-color-scheme:dark){.bg{fill:#0b1020}.card{fill:#121a2b;stroke:#1f2a3f}.fg{fill:#e7ecf5}.dim{fill:#8b97ad}',
  '.faint{fill:#6b7a94}.track{stroke:#1f2a3f}.pend{fill:#0b1020;stroke:#33415c}.chip{fill:#1a2440}.ok{fill:#4ade80}',
  '.bad{fill:#f87171}.okS{stroke:#4ade80}.badS{stroke:#f87171}.wait{fill:#fbbf24}.waitS{stroke:#fbbf24}',
  '.stage{fill:#141a30}.floor{fill:#1c2343}.bubble{fill:#1a2440;stroke:#33415c}.bubbleF{fill:#1a2440}}',
].join('')

type TextOptions = { anchor?: 'end' | 'middle'; weight?: number; spacing?: number; mono?: boolean; opacity?: number }

/** One <text>: `cls` is the color class, `size` the font size. */
function txt(x: number, y: number, text: string, size: number, cls: string, o: TextOptions = {}): string {
  const attrs = [
    `x="${Number(x.toFixed(1))}"`,
    `y="${Number(y.toFixed(1))}"`,
    `class="${cls}${o.mono === true ? ' mono' : ''}"`,
    `font-size="${size}"`,
    o.anchor === undefined ? '' : `text-anchor="${o.anchor}"`,
    o.weight === undefined ? '' : `font-weight="${o.weight}"`,
    o.spacing === undefined ? '' : `letter-spacing="${o.spacing}"`,
    o.opacity === undefined ? '' : `opacity="${o.opacity}"`,
  ].filter(Boolean)
  return `<text ${attrs.join(' ')}>${esc(text)}</text>`
}

/** Lines of wrapped text, one <text> each, starting at baseline `y`; returns the svg and the next free baseline. */
function para(x: number, y: number, lines: readonly string[], size: number, cls: string, lh: number, o: TextOptions = {}): { svg: string; y: number } {
  return { svg: lines.map((line, i) => txt(x, y + i * lh, line, size, cls, o)).join(''), y: y + lines.length * lh }
}

const GRADIENTS = (left: number, right: number): string =>
  '<linearGradient id="crewArc" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6E8BFF"/><stop offset=".55" stop-color="#A78BFA"/><stop offset="1" stop-color="#F472B6"/></linearGradient>' +
  `<linearGradient id="crewRail" gradientUnits="userSpaceOnUse" x1="${left}" y1="0" x2="${right}" y2="0"><stop offset="0" stop-color="#6E8BFF"/><stop offset=".55" stop-color="#A78BFA"/><stop offset="1" stop-color="#F472B6"/></linearGradient>`

function header(view: View, y: number): { svg: string; height: number } {
  const { run, now } = view
  const t = totals(view)
  const isRun = run.id !== ''
  const cx = W - 46
  const cy = y + 38
  const r = 22
  const c = 2 * Math.PI * r
  const maxW = cx - r - 12 - PAD
  const isGraded = run.score !== null && run.verdict !== null && run.endedAt !== null
  const counts = phaseCount(run)
  const share = !isRun ? 0 : isGraded ? (run.score ?? 0) / 100 : progressOf(run)
  const centre = !isRun ? String(t.running) : isGraded ? String(run.score) : `${counts.done}/${counts.total}`
  const caption = !isRun ? 'WORKING' : isGraded ? (run.verdict === 'pass' ? 'PASS' : 'FAIL') : 'PHASES'
  const capClass = isGraded ? (run.verdict === 'pass' ? 'ok' : 'bad') : 'faint'
  const stroke = isGraded ? (run.verdict === 'pass' ? 'class="okS"' : 'class="badS"') : 'stroke="url(#crewArc)"'
  const why = !isRun ? `${t.running} agents working` : isGraded ? `Final grade ${run.score}/100` : `${counts.done} of ${counts.total} phases finished`
  const arc =
    share > 0
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" ${stroke} stroke-width="5" stroke-linecap="round" stroke-dasharray="${(Math.min(1, share) * c).toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 ${cx} ${cy})"/>`
      : ''
  const parts: string[] = [
    `<g><title>${esc(why)}</title>`,
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" class="track" stroke-width="5"/>`,
    arc,
    txt(cx, cy + 4.5, centre, centre.length > 3 ? 11.5 : 13, 'fg', { anchor: 'middle', weight: 700 }),
    txt(cx, cy + 36, caption, 8.5, capClass, { anchor: 'middle', weight: 700, spacing: 1 }),
    '</g>',
  ]

  const titleLines = wrapPx(isRun ? run.title : 'Agents', 17, maxW, 3, { bold: true })
  const title = para(PAD, y + 30, titleLines, 17, 'fg', 21, { weight: 650 })
  let ty = title.y - 21 + 20
  parts.push(title.svg)
  const meta = (text: string, cls = 'dim'): void => {
    parts.push(txt(PAD, ty, fitPx(text, 11.5, maxW), 11.5, cls))
    ty += 15.5
  }
  const cost = isRun ? `≈${costText(t.costUsd)} est. · lead ${costText(t.leadCostUsd)} · agents ${costText(t.agentCostUsd)}` : `≈${costText(t.costUsd)} est.`
  if (!isRun) {
    meta(`${t.running} working · ${t.done} done${t.failed > 0 ? ` · ${t.failed} stopped` : ''}`)
    meta(cost)
    meta(`tokens ${splitText(t.split, 'cache reads')}`)
  } else {
    const end = run.endedAt ?? now
    const when = run.endedAt === null ? `started ${stampText(run.startedAt, now)}${zoneSuffix()} · ${durationText(end - run.startedAt)} so far` : `${stampText(run.startedAt, now)}–${clockText(end)}${zoneSuffix()} · took ${durationText(end - run.startedAt)}`
    meta(`${SIZE_LABEL[run.size]} · ${when}`)
    if (run.repo !== '') meta(run.repo)
    const fix = fixRoundOf(run)
    if (fix > 0) meta(`Fix round ${fix} in progress · last grade ${run.score}/100 FAIL`, 'bad')
    meta(cost)
    meta(`tokens ${splitText(t.split, 'cache reads')}`)
  }
  let bottom = Math.max(ty, y + 82)

  const roles = roleCosts(view)
  if (t.costUsd > 0 && roles.length > 1) {
    const barW = W - 2 * PAD
    let x = PAD
    const segs = roles
      .map(rc => {
        const w = rc.share * barW
        const seg = `<rect x="${x.toFixed(1)}" y="${bottom - 4}" width="${w.toFixed(1)}" height="5" fill="${ROLE_COLOR[rc.role] ?? ROLE_COLOR.agent}"/>`
        x += w
        return seg
      })
      .join('')
    parts.push(`<clipPath id="crewCost"><rect x="${PAD}" y="${bottom - 4}" width="${barW}" height="5" rx="2.5"/></clipPath><g clip-path="url(#crewCost)"><rect x="${PAD}" y="${bottom - 4}" width="${barW}" height="5" class="chip"/>${segs}</g>`)
    parts.push(txt(PAD, bottom + 14, fitPx(`Cost by role: ${roleSharesText(roles)}`, 10.5, barW), 10.5, 'dim'))
    bottom += 22
  }
  return { svg: parts.join(''), height: Math.ceil(bottom + 8 - y) }
}

function rail(run: Run, now: number, y: number): { svg: string; height: number } {
  const n = run.phases.length
  if (n === 0) return { svg: '', height: 0 }
  const left = 44
  const right = W - 44
  const step = n === 1 ? 200 : (right - left) / (n - 1)
  const xAt = (i: number) => (n === 1 ? W / 2 : left + i * step)
  const lineY = y + 16
  const labelW = Math.min(Math.max(step - 4, 40), 72)
  const reached = run.phases.reduce((last, p, i) => (p.state === 'pending' ? last : i), -1)
  const parts: string[] = [`<line x1="${xAt(0)}" y1="${lineY}" x2="${xAt(n - 1)}" y2="${lineY}" class="track" stroke-width="2.5" stroke-linecap="round"/>`]
  if (reached > 0) {
    parts.push(`<line x1="${xAt(0)}" y1="${lineY}" x2="${xAt(reached)}" y2="${lineY}" stroke="url(#crewRail)" stroke-width="2.5" stroke-linecap="round"/>`)
  }
  const activeAt = run.phases.findIndex(p => p.state === 'active')
  if (activeAt >= 0 && activeAt < n - 1) {
    parts.push(
      `<line x1="${xAt(activeAt)}" y1="${lineY}" x2="${xAt(activeAt + 1)}" y2="${lineY}" stroke="url(#crewRail)" stroke-width="2.5" stroke-dasharray="3 7" opacity=".7">` +
        `<animate attributeName="stroke-dashoffset" from="0" to="-20" dur="1s" begin="${since(now, 1000)}" repeatCount="indefinite"/></line>`,
    )
  }
  const labels = run.phases.map(p => wrapPx(p.label, 10.5, labelW, 2, { bold: p.state === 'active' }))
  const rows = Math.max(1, ...labels.map(l => l.length))
  const timeY = lineY + 27 + rows * 12.5 + 1
  run.phases.forEach((p, i) => {
    const x = xAt(i)
    const label = para(x, lineY + 27, labels[i] ?? [], 10.5, p.state === 'active' ? 'fg' : p.state === 'pending' || p.state === 'skipped' ? 'faint' : 'dim', 12.5, {
      anchor: 'middle',
      ...(p.state === 'active' ? { weight: 650 } : {}),
    }).svg
    const spentMs = elapsedOf(p, now)
    const pass = revisitText(p)
    const timeText =
      p.state === 'skipped'
        ? 'skipped'
        : [spentMs >= 1000 ? durationText(spentMs) : p.state === 'active' && p.startedAt != null ? 'just started' : '', pass].filter(Boolean).join(' · ')
    const timeClass = p.state === 'failed' ? 'bad' : p.state === 'active' ? 'fg' : 'faint'
    const time = timeText === '' ? '' : txt(x, timeY, timeText, 9.5, timeClass, { anchor: 'middle' })
    let node: string
    if (p.state === 'done') {
      node = `<circle cx="${x}" cy="${lineY}" r="8.5" fill="url(#crewArc)"/><path d="M${x - 3.6} ${lineY}l2.4 2.4 4.8-4.9" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
    } else if (p.state === 'active') {
      node =
        `<circle cx="${x}" cy="${lineY}" r="8.5" fill="url(#crewArc)" opacity=".5"><animate attributeName="r" values="8.5;17" dur="1.6s" begin="${since(now, 1600)}" repeatCount="indefinite"/>` +
        `<animate attributeName="opacity" values=".5;0" dur="1.6s" begin="${since(now, 1600)}" repeatCount="indefinite"/></circle>` +
        `<circle cx="${x}" cy="${lineY}" r="8.5" fill="url(#crewArc)" filter="url(#crewGlow)"/><circle cx="${x}" cy="${lineY}" r="3" fill="#fff"/>`
    } else if (p.state === 'failed') {
      node = `<circle cx="${x}" cy="${lineY}" r="8.5" class="bad"/><path d="M${x - 3} ${lineY - 3}l6 6M${x + 3} ${lineY - 3}l-6 6" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>`
    } else if (p.state === 'skipped') {
      node = `<circle cx="${x}" cy="${lineY}" r="7.5" class="pend" stroke-width="1.5" stroke-dasharray="2 3"/>`
    } else {
      node = `<circle cx="${x}" cy="${lineY}" r="7.5" class="pend" stroke-width="2"/>`
    }
    parts.push(`<g><title>${esc(`${p.label}: ${p.state}${p.note ? ` · ${p.note}` : ''}`)}</title>${node}${label}${time}</g>`)
  })
  return { svg: parts.join(''), height: Math.ceil(timeY - y + 6) }
}

/** Under the rail: which step, the phase's note, and an honest estimate. */
function progressLine(run: Run, now: number, y: number): { svg: string; height: number } {
  const e = estimateOf(run, now)
  const maxW = W - 2 * PAD
  const parts: string[] = [txt(PAD, y + 13, fitPx(whereText(run, e), 11.5, maxW, { bold: true }), 11.5, 'fg', { weight: 600 })]
  let ly = y + 29
  const eta = etaText(e, now)
  const etaLines = wrapPx(eta, 10.5, maxW, 2)
  const etaPara = para(PAD, ly, etaLines, 10.5, e.leftMs === null ? 'faint' : 'dim', 13.5)
  parts.push(etaPara.svg)
  ly = etaPara.y
  const current = run.phases.find(p => p.state === 'active') ?? run.phases.find(p => p.state === 'failed')
  if (current !== undefined && current.note !== '') {
    const note = para(PAD, ly + 1, wrapPx(`Lead's note: ${current.note}`, 10.5, maxW, 2), 10.5, 'dim', 13.5)
    parts.push(note.svg)
    ly = note.y
  }
  return { svg: parts.join(''), height: Math.ceil(ly - y + 8) }
}

const pctText = (share: number): string => (share > 0 && share < 0.01 ? '<1%' : `${Math.round(share * 100)}%`)

/** How an agent stands on the stage. The lead coordinates: it is only drawn at work when no one else is. */
const poseOf = (a: AgentRun, othersWorking: boolean): Pose =>
  a.status === 'done' ? 'done' : a.status === 'failed' ? 'failed' : a.id === 'lead' && othersWorking ? 'waiting' : 'working'

/** Name, then what is known of it now, for a figure's hover text. */
const figureTitle = (a: AgentRun, name: string, now: number): string => {
  const said = a.status === 'running' ? a.activity : (a.outcome ?? a.activity)
  return `${name}${a.description ? ` · ${a.description}` : ''} · ${modelName(a.model) || a.type} · ${a.status} · ${durationText((a.endedAt ?? now) - a.startedAt)} · ≈${costText(a.costUsd)}${said ? `\n${said}` : ''}`
}

/**
 * The crew on a stage: one figure per agent shown, the newest one at work bigger and bobbing, with what it is doing
 * in a bubble, and the grade held up by the grader. Under each figure, its name and one fact: how long it has been
 * at work (or that it went quiet), what it cost, or that it stopped.
 */
function stage(view: View, shown: readonly AgentRun[], y: number): { svg: string; height: number } {
  const { run, now } = view
  const x0 = 16
  const width = W - 32
  const slot = width / Math.max(1, shown.length)
  const working = shown.filter(a => a.status === 'running' && a.id !== 'lead')
  const star = working.at(-1) ?? shown.find(a => a.id === 'lead' && a.status === 'running')
  const isCmd = star !== undefined && star.activity.startsWith('$')
  const said = star === undefined ? [] : wrapPx(star.activity === '' ? 'Thinking' : star.activity, 10.5, 196, 2, { mono: isCmd })
  const big = Math.min(58, slot - 14)
  const small = Math.min(44, slot - 18)
  const bubbleH = said.length === 0 ? 0 : 12 + said.length * 13
  const floor = y + 10 + (bubbleH > 0 ? bubbleH + 12 : 8) + big
  const height = floor - y + 40
  const parts: string[] = [
    `<clipPath id="crewStage"><rect x="${x0}" y="${y}" width="${width}" height="${height}" rx="14"/></clipPath>`,
    `<g clip-path="url(#crewStage)"><rect x="${x0}" y="${y}" width="${width}" height="${height}" class="stage"/><rect x="${x0}" y="${floor}" width="${width}" height="40" class="floor"/></g>`,
  ]
  const centre = (i: number): number => x0 + slot * (i + 0.5)
  shown.forEach((a, i) => {
    const cx = centre(i)
    const pose = poseOf(a, working.length > 0)
    const isUp = a === star && a.id !== 'lead'
    const size = isUp ? big : small
    const quiet = a.id === 'lead' || a.status !== 'running' ? 0 : quietMs(a, now)
    const isStuck = quiet >= STUCK_MS
    const isQuiet = quiet >= QUIET_MS
    const halo = a.status !== 'running' || pose === 'waiting' ? undefined : isStuck ? '#dc2626' : isQuiet ? '#d97706' : (ROLE_COLOR[a.role] ?? ROLE_COLOR.agent)
    const name = ROLE_LABEL[a.role] ?? clip(a.role, 16)
    const fact =
      a.status === 'failed' ? ['stopped', 'bad']
      : a.status === 'done' ? [`≈${costText(a.costUsd)}`, 'dim']
      : isStuck ? ['may be stuck', 'bad']
      : isQuiet ? [`quiet ${ageText(quiet)}`, 'wait']
      : pose === 'waiting' ? ['waiting', 'dim']
      : [durationText(now - a.startedAt), 'dim']
    parts.push(
      `<g><title>${esc(figureTitle(a, name, now))}</title>`,
      figure(a.role, cx - size / 2, floor - size + 3, size, pose, { bob: isUp && !isStuck, ...(halo === undefined ? {} : { halo }), since: since(now, 1200) }),
      txt(cx, floor + 16, fitPx(name, 10.5, slot - 6, { bold: true }), 10.5, 'fg', { anchor: 'middle', weight: 650 }),
      txt(cx, floor + 29, fitPx(fact[0] ?? '', 9.5, slot - 6), 9.5, fact[1] ?? 'dim', { anchor: 'middle' }),
      '</g>',
    )
  })
  // The grader holds up its latest score.
  const graderAt = shown.map(a => a.role).lastIndexOf('grader')
  if (run.score !== null && run.verdict !== null && graderAt >= 0) {
    const cx = Math.min(centre(graderAt) + small / 2 - 4, W - 46)
    const sy = floor - small - 18
    const isPass = run.verdict === 'pass'
    parts.push(
      `<g transform="rotate(6 ${cx + 15} ${sy + 10})"><title>${esc(`Latest grade ${run.score}/100 ${run.verdict.toUpperCase()}`)}</title><rect x="${cx}" y="${sy}" width="30" height="20" rx="5" class="bg ${isPass ? 'okS' : 'badS'}" stroke-width="2"/>`,
      txt(cx + 15, sy + 14.5, String(run.score), 12, isPass ? 'ok' : 'bad', { anchor: 'middle', weight: 750 }),
      '</g>',
    )
  }
  if (star !== undefined && said.length > 0) {
    const i = shown.indexOf(star)
    const cx = centre(i)
    const bw = Math.min(220, Math.max(...said.map(l => widthOf(l, 10.5, { mono: isCmd }))) + 20)
    const bx = Math.max(24, Math.min(cx - bw / 2, W - 24 - bw))
    const by = y + 10
    const tx = Math.max(bx + 14, Math.min(cx, bx + bw - 14))
    parts.push(
      `<g><title>${esc(star.activity)}</title><rect x="${bx.toFixed(1)}" y="${by}" width="${bw.toFixed(1)}" height="${bubbleH}" rx="10" class="bubble" stroke-width="1"/>`,
      `<path d="M${(tx - 6).toFixed(1)} ${by + bubbleH - 1}L${tx.toFixed(1)} ${by + bubbleH + 7}L${(tx + 6).toFixed(1)} ${by + bubbleH - 1}Z" class="bubbleF"/>`,
      para(bx + 10, by + 16, said, 10.5, 'fg', 13, { mono: isCmd }).svg,
      '</g>',
    )
  }
  return { svg: parts.join(''), height }
}

/**
 * The cast: one figure per role, in the order the roles first came on. A role that ran more than once (a fix round,
 * parallel streams) is drawn as its latest visit, or its running one, with the cost of all its visits.
 */
export function castOf(rows: readonly AgentRun[]): AgentRun[] {
  const order: string[] = []
  const byRole = new Map<string, AgentRun[]>()
  for (const a of rows) {
    const list = byRole.get(a.role)
    if (list === undefined) {
      order.push(a.role)
      byRole.set(a.role, [a])
    } else list.push(a)
  }
  return order.map(role => {
    const visits = byRole.get(role) ?? []
    const face = visits.filter(a => a.status === 'running').at(-1) ?? visits.at(-1)
    return { ...(face as AgentRun), costUsd: visits.reduce((sum, a) => sum + a.costUsd, 0) }
  })
}

/** One agent in the crew list: its figure, name, model and round, cost; then tools, time, silence and tokens. */
function agentRow(a: AgentRun, y: number, now: number): { svg: string; height: number } {
  const left = 52
  const right = W - 24
  const room = right - left
  const quiet = a.id === 'lead' ? 0 : quietMs(a, now)
  const isStuck = quiet >= STUCK_MS
  const isQuiet = quiet >= QUIET_MS
  const name = ROLE_LABEL[a.role] ?? clip(a.role, 16)
  const model = modelName(a.model)
  let px = left + widthOf(name, 12, { bold: true }) + 7
  let chips = ''
  const chip = (text: string, cls: string): void => {
    const w = widthOf(text, 9.5, { bold: true }) + 14
    chips += `<g transform="translate(${px.toFixed(1)} ${y + 3})"><rect class="chip" width="${w.toFixed(1)}" height="16" rx="8"/>${txt(w / 2, 11.4, text, 9.5, cls, { anchor: 'middle', weight: 600 })}</g>`
    px += w + 5
  }
  if (model !== '') chip(model, 'dim')
  if ((a.round ?? 0) > 0 && a.isCrew) chip(`fix ${a.round}`, 'wait')
  const sp = splitText(splitOf(a))
  const took = durationText((a.endedAt ?? now) - a.startedAt)
  const toolText = a.tools === undefined ? '' : `${a.tools} tool${a.tools === 1 ? '' : 's'} · `
  const ageNote = a.status !== 'running' || a.id === 'lead' ? (a.status === 'failed' ? ' · stopped' : '') : isStuck ? ` · no activity for ${ageText(quiet)}: may be stuck` : isQuiet ? ` · quiet for ${ageText(quiet)}` : ''
  const rightW = widthOf(sp, 10)
  let leftText = `${toolText}${took}${ageNote}`
  if (widthOf(leftText, 10) + rightW + 12 > room) leftText = `${toolText}${took}${isStuck ? ' · may be stuck' : isQuiet ? ` · quiet ${ageText(quiet)}` : ''}`
  const metaClass = isStuck || a.status === 'failed' ? 'bad' : isQuiet ? 'wait' : 'dim'
  const pose = a.status === 'done' ? 'done' : a.status === 'failed' ? 'failed' : 'working'
  const svg = [
    `<g><title>${esc(figureTitle(a, name, now))}</title>`,
    figure(a.role, 22, y, 24, pose),
    txt(left, y + 15, name, 12, 'fg', { weight: 650 }),
    chips,
    txt(right, y + 15, `≈${costText(a.costUsd)}`, 11.5, 'fg', { anchor: 'end', weight: 650 }),
    txt(left, y + 30, fitPx(leftText, 10, room - rightW - 12), 10, metaClass),
    txt(right, y + 30, sp, 10, 'dim', { anchor: 'end' }),
    '</g>',
  ].join('')
  return { svg, height: 38 }
}

type CriterionState = 'pass' | 'fail' | 'qa-pass' | 'qa-fail' | 'blocked' | 'open'

const stateOfCriterion = (c: Criterion): CriterionState =>
  c.pass === true ? 'pass' : c.pass === false ? 'fail' : c.qa === 'pass' ? 'qa-pass' : c.qa === 'fail' ? 'qa-fail' : c.qa === 'blocked' ? 'blocked' : 'open'

/** One cell of the criteria table: what QA, or the grader, found for a criterion. Empty until it is checked. */
function cell(found: 'pass' | 'fail' | 'blocked' | null, cx: number, cy: number): string {
  if (found === 'pass') return `<circle cx="${cx}" cy="${cy}" r="7.5" class="ok" opacity=".16"/><path d="M${cx - 3.2} ${cy}l2.2 2.2 4.2-4.3" fill="none" class="okS" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
  if (found === 'fail') return `<circle cx="${cx}" cy="${cy}" r="7.5" class="bad" opacity=".16"/><path d="M${cx - 2.6} ${cy - 2.6}l5.2 5.2M${cx + 2.6} ${cy - 2.6}l-5.2 5.2" class="badS" stroke-width="1.8" stroke-linecap="round"/>`
  if (found === 'blocked') return `<circle cx="${cx}" cy="${cy}" r="7.5" class="wait" opacity=".18"/><path d="M${cx} ${cy - 3.4}v3.6M${cx} ${cy + 3}v.1" class="waitS" stroke-width="1.8" stroke-linecap="round"/>`
  return `<circle cx="${cx}" cy="${cy}" r="6.5" fill="none" class="pend" stroke-width="1.2"/>`
}

/** The verdict in a few words: what is proven, or which criteria fail and whether they are being fixed. */
export function verdictText(run: Run): string {
  if (run.verdict === null) return ''
  const c = criteriaCounts(run)
  if (run.verdict === 'pass') return c.total === 0 ? 'Passed' : `Ready: ${c.passed} of ${c.total} criteria proven`
  const failed = run.criteria.filter(x => x.pass === false).map(x => x.id)
  const what = failed.length === 0 ? 'the grade failed' : `${idRanges(failed)} failed`
  return `Not ready: ${what}${run.endedAt === null && fixRoundOf(run) > 0 ? ', being fixed' : ''}`
}

const STATE_FILL: Record<CriterionState, string> = {
  pass: 'class="ok"',
  fail: 'class="bad"',
  'qa-pass': 'class="ok" opacity=".4"',
  'qa-fail': 'class="bad" opacity=".4"',
  blocked: 'class="wait" opacity=".8"',
  open: 'class="chip"',
}

/** Counts of criteria by what is known about them. */
export function criteriaCounts(run: Run): { total: number; passed: number; failed: number; qaChecked: number; blocked: number; open: number } {
  const states = run.criteria.map(stateOfCriterion)
  const n = (s: CriterionState) => states.filter(x => x === s).length
  return {
    total: states.length,
    passed: n('pass'),
    failed: n('fail'),
    // What QA itself reported (a pass or a fail), not what the grader later decided.
    qaChecked: run.criteria.filter(c => c.qa === 'pass' || c.qa === 'fail').length,
    blocked: run.criteria.filter(c => c.qa === 'blocked' && c.pass === null).length,
    open: n('open'),
  }
}

/** The review line: nothing until a review exists, and a note when it predates the last grade. */
export function reviewText(run: Run): string {
  const review = latest(run, 'review')
  if (review === undefined) return 'Review: not reviewed yet'
  const f = run.findings
  const nits = f.nit > 0 ? ` · ${f.nit} nit` : ''
  const stale = review.round < run.round && run.verdict === 'fail' && run.endedAt === null ? ` · re-review pending (fix round ${run.round})` : ''
  // Found before a fix round whose re-grade passed: the count is what was found, not what is still open. Every grade
  // raises the round, so a review is from before the fix only when a whole round lies between it and the last grade.
  const closed = review.round < run.round - 1 && run.verdict === 'pass' ? ' · before the fix, re-graded PASS' : ''
  // A re-check in the same round (a run without a grader): say what the first review found, so it leaves a trace.
  const first = run.artifacts.filter(a => a.kind === 'review' && a !== review && (a.part ?? '') === (review.part ?? '') && a.round === review.round).pop()?.findings
  const recheck = first !== undefined && first.blocker + first.major > 0 ? ` · re-check (was ${first.blocker} blocker, ${first.major} major)` : ''
  return `Review${review.round >= 1 ? ` (fix ${review.round})` : ''}: ${f.blocker} blocker · ${f.major} major · ${f.minor} minor${nits}${stale}${closed}${recheck}`
}

/** "first try FAIL 72 → fix 1 PASS 91": the grade of the first pass, then of each fix round. */
export const gradesText = (run: Run): string =>
  (run.grades ?? []).map(g => `${g.round <= 1 ? 'first try' : `fix ${g.round - 1}`} ${g.verdict === 'pass' ? 'PASS' : 'FAIL'} ${g.score}`).join(' → ')

/** "C1, C2, C3, C7" → "C1–C3, C7". */
export function idRanges(ids: readonly string[]): string {
  const out: string[] = []
  let i = 0
  while (i < ids.length) {
    const m = /^(\D*)(\d+)$/.exec(ids[i] ?? '')
    let j = i
    while (m !== null && j + 1 < ids.length && ids[j + 1] === `${m[1]}${Number(m[2]) + (j + 1 - i)}`) j += 1
    out.push(j - i >= 2 ? `${ids[i]}–${ids[j]}` : ids.slice(i, j + 1).join(', '))
    i = j + 1
  }
  return out.join(', ')
}

/** A run without a grade phase (reviewer and QA only) is never graded: its criteria are QA's alone. */
export const hasGrader = (run: Run): boolean => run.verdict !== null || run.phases.some(p => p.id === 'grade')

/** "PASS 91/100 · 3 of 4 passed · 4 QA-checked", or for a run without a grader "no grader in this run · 4 of 4 QA-checked". */
export function acceptanceText(run: Run): string {
  const c = criteriaCounts(run)
  if (!hasGrader(run)) return `no grader in this run · ${c.qaChecked} of ${c.total} QA-checked`
  const grade = run.verdict === null ? 'not graded yet' : `${run.verdict.toUpperCase()} ${run.score}/100`
  return `${grade} · ${c.passed} of ${c.total} passed · ${c.qaChecked} QA-checked`
}

/** "Lead 56% · Reviewer 20% · QA 12% · Grader 8% · others 4%": the four largest, and the rest as one share. */
export function roleSharesText(roles: readonly { role: string; share: number }[]): string {
  const pct = (s: number): string => (s < 0.01 ? '<1%' : `${Math.round(s * 100)}%`)
  const top = roles.slice(0, 4).map(rc => `${ROLE_LABEL[rc.role] ?? clip(rc.role, 12)} ${pct(rc.share)}`)
  const rest = roles.slice(4).reduce((sum, rc) => sum + rc.share, 0)
  return [...top, ...(roles.length > 4 ? [`others ${pct(rest)}`] : [])].join(' · ')
}

/** How many criteria to draw in full; the rest collapse into one line so the drawing stays inside the Svg limit. */
function gradeCard(run: Run, y: number, fullCount = run.criteria.length): { svg: string; height: number } {
  const inner = W - 32
  const x0 = 32
  const xr = W - 32
  const body: string[] = []
  const counts = criteriaCounts(run)
  let cy = y + 24
  body.push(txt(x0, cy, 'ACCEPTANCE', 9.5, 'faint', { weight: 700, spacing: 1.2 }))
  if (run.verdict !== null && run.score !== null) {
    const isPass = run.verdict === 'pass'
    body.push(
      `<rect x="${xr - 62}" y="${y + 11}" width="62" height="20" rx="10" class="${isPass ? 'ok' : 'bad'}" opacity=".16"/>`,
      txt(xr - 31, y + 25, isPass ? 'PASS' : 'FAIL', 10, isPass ? 'ok' : 'bad', { anchor: 'middle', weight: 750, spacing: 1 }),
      `<text x="${xr - 72}" y="${y + 26}" text-anchor="end" class="fg" font-size="16" font-weight="700">${run.score}<tspan class="dim" font-size="11" font-weight="500">/100</tspan></text>`,
    )
  } else {
    body.push(txt(xr, cy, hasGrader(run) ? 'not graded yet' : 'no grader in this run', 11, 'faint', { anchor: 'end' }))
  }
  cy += 20
  const graded = `${counts.passed} of ${counts.total} passed${counts.failed > 0 ? ` · ${counts.failed} failed` : ''} · ${counts.qaChecked} QA-checked`
  const summary = `${hasGrader(run) ? graded : `${counts.qaChecked} of ${counts.total} QA-checked`}${counts.blocked > 0 ? ` · ${counts.blocked} blocked` : ''}`
  const headline = verdictText(run)
  if (headline !== '') {
    cy += 2
    body.push(txt(x0, cy, fitPx(headline, 13.5, inner - 90, { bold: true }), 13.5, 'fg', { weight: 650 }))
    cy += 18
  }
  body.push(txt(x0, cy, fitPx(summary, 11, inner - 90), 11, 'dim'))
  // One cell per criterion, colored by what is known about it.
  if (counts.total > 0) {
    const gap = counts.total > 60 ? 0.5 : 3
    const cell = Math.max(0.5, (xr - x0 - gap * (counts.total - 1)) / counts.total)
    cy += 9
    run.criteria.forEach((c, i) => {
      body.push(`<rect x="${(x0 + i * (cell + gap)).toFixed(1)}" y="${cy}" width="${cell.toFixed(1)}" height="5" rx="2.5" ${STATE_FILL[stateOfCriterion(c)]}/>`)
    })
    cy += 5
  }
  cy += 17
  body.push(txt(x0, cy, fitPx(reviewText(run), 11, inner - 16), 11, run.artifacts.some(a => a.kind === 'review') ? 'dim' : 'faint'))
  const history = gradesText(run)
  if (history !== '') {
    cy += 16
    body.push(txt(x0, cy, fitPx(`Grades: ${history}`, 11, inner - 16), 11, 'dim'))
  }
  // A grade belongs to the code it judged: say so when the code has moved on since.
  const judged = gradedTree(run)
  const current = latestTree(run)
  if (judged !== undefined && current !== null && current.tree !== judged) {
    cy += 16
    body.push(txt(x0, cy, fitPx(`Code changed since this grade (${judged.slice(0, 7)} → ${current.tree.slice(0, 7)})`, 11, inner - 16), 11, 'wait', { weight: 600 }))
  }
  cy += 12
  if (run.criteria.length > 0) {
    body.push(txt(xr - 40, cy + 6, 'QA', 8.5, 'faint', { anchor: 'middle', weight: 700, spacing: 0.8 }), txt(xr - 12, cy + 6, 'GRADE', 8.5, 'faint', { anchor: 'middle', weight: 700, spacing: 0.8 }))
    cy += 14
  }

  // Every criterion, in full, with how it is checked and what QA and the grader found.
  const textX = 58
  const anyChecked = run.criteria.some(c => c.qa !== null || c.pass !== null)
  // When there are too many to draw, what matters stays in full (failed, blocked, open), what passed collapses first.
  const rank = (c: Criterion) => ({ fail: 0, 'qa-fail': 0, blocked: 0, open: 1, 'qa-pass': 2, pass: 3 })[stateOfCriterion(c)]
  const collapsed = new Set(
    run.criteria
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
      .slice(Math.max(0, fullCount))
      .map(x => x.c),
  )
  run.criteria.forEach(c => {
    if (collapsed.has(c)) return
    const state = stateOfCriterion(c)
    const verify = fitPx(c.verify, 9, 80, { bold: true })
    const verifyW = widthOf(verify, 9, { bold: true }) + 12
    const chipRight = xr - 56
    const textW = Math.max(80, chipRight - verifyW - 8 - textX)
    const text = para(textX, cy + 12, wrapPx(c.text, 11.5, textW, 8), 11.5, 'fg', 14.5)
    const verifyChip = `<rect x="${(chipRight - verifyW).toFixed(1)}" y="${cy + 1}" width="${verifyW.toFixed(1)}" height="14" rx="7" class="chip"/>${txt(chipRight - verifyW / 2, cy + 11, verify, 9, 'dim', { anchor: 'middle', weight: 600 })}`
    let rowEnd = text.y
    const said = c.pass !== null ? `Grader: ${c.evidence}` : c.qa !== null ? `QA ${c.qa}: ${c.evidence}` : ''
    const isBad = state === 'fail' || state === 'qa-fail' || state === 'blocked'
    let evidence = ''
    if (said !== '' && c.evidence !== '') {
      const ev = para(textX, rowEnd, wrapPx(said, 10, xr - textX, isBad ? 3 : 1), 10, isBad ? (state === 'blocked' ? 'wait' : 'bad') : 'dim', 12.5)
      evidence = ev.svg
      rowEnd = ev.y
    } else if (said !== '' && state === 'blocked') {
      evidence = txt(textX, rowEnd, 'QA blocked', 10, 'wait')
      rowEnd += 12.5
    } else if (state === 'open' && anyChecked) {
      evidence = txt(textX, rowEnd, 'not checked yet', 10, 'faint')
      rowEnd += 12.5
    }
    body.push(
      `<g><title>${esc(`${c.id} [${c.verify}] ${c.text}${c.evidence ? ` — ${c.evidence}` : ''}`)}</title>${cell(c.qa, xr - 40, cy + 8)}${cell(c.pass === null ? null : c.pass ? 'pass' : 'fail', xr - 12, cy + 8)}`,
      txt(x0, cy + 12, c.id, 10, 'faint', { mono: true }),
      text.svg,
      verifyChip,
      evidence,
      '</g>',
    )
    cy = rowEnd + 7
  })
  if (collapsed.size > 0) {
    const rest = run.criteria.filter(c => collapsed.has(c))
    const n = (s: CriterionState) => rest.filter(c => stateOfCriterion(c) === s).length
    const bits = [`${n('pass')} passed`, ...(n('fail') > 0 ? [`${n('fail')} failed`] : []), ...(n('qa-pass') > 0 ? [`${n('qa-pass')} QA-passed`] : []), ...(n('qa-fail') + n('blocked') > 0 ? [`${n('qa-fail') + n('blocked')} QA failed or blocked`] : []), ...(n('open') > 0 ? [`${n('open')} not checked`] : [])]
    const ids = idRanges(rest.map(c => c.id))
    cy += 2
    const more = para(x0, cy + 10, [...wrapPx(`+${rest.length} more: ${ids}`, 10.5, inner - 16, 5), bits.join(' · ')], 10.5, 'dim', 13.5)
    body.push(more.svg)
    cy = more.y + 6
  }

  if (run.verdict === 'fail' && run.fixes.length > 0) {
    cy += 3
    body.push(txt(x0, cy + 8, run.endedAt === null ? 'BEING FIXED' : 'STILL FAILING', 9.5, 'faint', { weight: 700, spacing: 1.2 }))
    cy += 22
    const shown = run.fixes.slice(0, 6)
    shown.forEach(fix => {
      const wrapped = wrapPx(fix, 11, xr - x0 - 16, 2)
      body.push(txt(x0, cy, '→', 11, 'bad'), para(x0 + 16, cy, wrapped, 11, 'fg', 14).svg)
      cy += wrapped.length * 14 + 3
    })
    if (run.fixes.length > shown.length) {
      body.push(txt(x0 + 16, cy, `+${run.fixes.length - shown.length} more in the grade`, 10.5, 'dim'))
      cy += 15
    }
  }
  const height = Math.ceil(cy - y + 6)
  return { svg: `<rect x="16" y="${y}" width="${inner}" height="${height}" rx="14" class="card" stroke-width="1"/>${body.join('')}`, height }
}

const MAX_ARTIFACTS = 10

/** What the roles handed in, newest first: who, what, when, and its summary; the oldest beyond the limit are counted. */
function storyCard(run: Run, y: number): { svg: string; height: number } {
  const x0 = 58
  const xr = W - 32
  const shown = run.artifacts.slice(-MAX_ARTIFACTS).reverse()
  const body: string[] = []
  let cy = y + 22
  shown.forEach(a => {
    const by = a.by === undefined ? '' : ` · by ${ROLE_LABEL[a.by] ?? a.by}`
    body.push(figure(a.by ?? 'agent', 28, cy - 15, 22, 'working'), txt(x0, cy, artifactLabel(a), 11, 'fg', { weight: 650 }), txt(xr, cy, `${clockText(a.at)}${by}`, 10, 'faint', { anchor: 'end' }))
    cy += 14
    if (a.summary !== '') {
      const s = para(x0, cy, wrapPx(a.summary, 10.5, xr - x0, 2), 10.5, 'dim', 13)
      body.push(s.svg)
      cy = s.y
    }
    cy += 10
  })
  if (run.artifacts.length > shown.length) {
    body.push(txt(x0, cy + 2, `+${run.artifacts.length - shown.length} earlier`, 10.5, 'faint'))
    cy += 16
  }
  const height = Math.ceil(cy - y)
  return { svg: `<rect x="16" y="${y}" width="${W - 32}" height="${height}" rx="14" class="card" stroke-width="1"/>${body.join('')}`, height }
}

/** Which agents get a card: the lead, everyone running, then the newest of the rest (oldest dropped first). */
export function pickRows(rows: readonly AgentRun[], max: number): { shown: AgentRun[]; hidden: AgentRun[] } {
  if (rows.length <= max) return { shown: [...rows], hidden: [] }
  const rank = (a: AgentRun) => (a.id === 'lead' ? 0 : a.status === 'running' ? 1 : 2)
  const keep = new Set(
    rows
      .map((a, i) => ({ a, i }))
      .sort((p, q) => rank(p.a) - rank(q.a) || q.i - p.i)
      .slice(0, max)
      .map(p => p.a),
  )
  return { shown: rows.filter(a => keep.has(a)), hidden: rows.filter(a => !keep.has(a)) }
}

const sectionLabel = (y: number, label: string, right = ''): string =>
  txt(PAD, y + 14, label, 9.5, 'faint', { weight: 700, spacing: 1.2 }) + (right === '' ? '' : txt(W - PAD, y + 14, right, 10.5, 'dim', { anchor: 'end' }))

/** The whole board as one SVG document and its size in CSS pixels; colors follow the system's light or dark appearance. */
export function boardDrawing(view: View): { svg: string; width: number; height: number } {
  // The Svg component takes at most 131,072 characters: criteria collapse (never vanish) until it fits.
  let shown = view.run.criteria.length
  let drawn = drawBoard(view, shown)
  while (drawn.svg.length > SVG_BUDGET && shown > 0) {
    shown = shown > 8 ? Math.floor(shown * 0.75) : shown - 1
    drawn = drawBoard(view, shown)
  }
  return drawn
}

const SVG_BUDGET = 120_000

function drawBoard(view: View, criteriaShown: number): { svg: string; width: number; height: number } {
  const { run, now } = view
  const rows = rowsOf(view)
  const { shown, hidden } = pickRows(rows, 12)
  const t = totals(view)
  let y = 0
  const body: string[] = []
  const head = header(view, y)
  body.push(head.svg)
  y += head.height
  if (shown.length > 0) {
    const onStage = pickRows(castOf(rows), 6).shown
    const st = stage(view, onStage, y + 8)
    body.push(st.svg)
    y += st.height + 8
  }
  if (run.id !== '' && run.phases.length > 0) {
    const r = rail(run, now, y)
    body.push(r.svg)
    y += r.height
    if (run.endedAt === null) {
      const p = progressLine(run, now, y + 4)
      body.push(p.svg)
      y += p.height + 4
    }
  }
  y += 8
  if (run.id !== '' && (run.criteria.length > 0 || run.verdict !== null)) {
    const card = gradeCard(run, y, criteriaShown)
    body.push(card.svg)
    y += card.height + 12
  }
  if (run.id !== '' && run.artifacts.length > 0) {
    body.push(sectionLabel(y, 'THE STORY SO FAR', `${run.artifacts.length} saved`))
    y += 22
    const card = storyCard(run, y)
    body.push(card.svg)
    y += card.height + 12
  }
  const crewRight = t.running > 0 ? `${t.running} working` : t.done + t.failed > 0 ? `${t.done} done${t.failed > 0 ? ` · ${t.failed} stopped` : ''}` : ''
  body.push(sectionLabel(y, run.id === '' ? 'THIS SESSION' : 'CREW', crewRight))
  y += 24
  if (shown.length === 0) {
    body.push(txt(PAD, y + 16, 'No agents yet. Start one with /crew:run, or any task that uses subagents.', 12, 'dim'))
    y += 30
  }
  if (hidden.length > 0) {
    const cost = hidden.reduce((sum, a) => sum + a.costUsd, 0)
    body.push(txt(PAD, y + 6, `${hidden.length} earlier agent${hidden.length === 1 ? '' : 's'} not shown · ≈${costText(cost)}`, 10.5, 'dim'))
    y += 18
  }
  for (const a of shown) {
    const row = agentRow(a, y, now)
    body.push(row.svg)
    y += row.height
  }
  y += 8
  if (run.dir !== '') {
    const dir = run.dir.replace(/^\/Users\/[^/]+/, '~')
    const room = W - 2 * PAD
    const text = widthOf(dir, 9.5, { mono: true }) <= room ? dir : `…${dir.slice(-Math.floor(room / (9.5 * 0.6)) + 1)}`
    body.push(txt(PAD, y + 14, text, 9.5, 'faint', { mono: true }))
    y += 22
  }
  const height = Math.ceil(y + 8)
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}">`,
    `<style>${STYLE}</style>`,
    '<defs>',
    GRADIENTS(44, W - 44),
    figureSymbols([...shown.map(a => a.role), ...run.artifacts.slice(-MAX_ARTIFACTS).map(a => a.by ?? 'agent')]),
    '<filter id="crewGlow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="2.2" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>',
    '</defs>',
    `<rect width="${W}" height="${height}" rx="18" class="bg"/>`,
    ...body,
    '</svg>',
  ].join('')
  return { svg, width: W, height }
}

export const boardSvg = (view: View): string => boardDrawing(view).svg

/** What the drawing says, for a reader that cannot see it. */
export function boardAlt(view: View): string {
  const t = totals(view)
  const { run, now } = view
  if (run.id === '') return `Agents of this session: ${t.running} working, ${t.done} finished, about ${costText(t.costUsd)}.`
  const e = estimateOf(run, now)
  const where = run.endedAt === null ? ` ${whereText(run, e)}.` : ' Finished.'
  const verdict = run.verdict === null ? ' Not graded yet.' : ` Graded ${run.score}/100 (${run.verdict}).`
  return `Crew run "${run.title}":${where} ${t.running} working, ${t.done} finished, about ${costText(t.costUsd)}.${verdict}`
}

// ── The board as text, for the terminal ────────────────────────────────────────────────────────────

export type Line = { text: string; tone: 'title' | 'normal' | 'dim' | 'ok' | 'bad' | 'active' }

/** The board as plain text: what the lead reads with kind "status", and what a finished run keeps as status.md. */
export const statusText = (view: View): string =>
  boardLines(view, 100)
    .map(line => line.text.trimEnd())
    .join('\n')

const STATE_MARK: Record<PhaseState, string> = { done: '●', active: '◉', failed: '✕', skipped: '◌', pending: '○' }

export function boardLines(view: View, columns: number): Line[] {
  const { run, now } = view
  const t = totals(view)
  const width = Math.max(40, Math.min(columns, 100))
  const lines: Line[] = []
  const push = (text: string, tone: Line['tone'] = 'normal'): void => {
    lines.push({ text, tone })
  }
  if (run.id === '') {
    push(`Agents · ${t.running} working · ${t.done} done${t.failed > 0 ? ` · ${t.failed} stopped` : ''} · ≈${costText(t.costUsd)}`, 'title')
  } else {
    for (const line of wrapCols(run.title, width, 2)) push(line, 'title')
    const end = run.endedAt ?? now
    const when = run.endedAt === null ? `started ${stampText(run.startedAt, now)}${zoneSuffix()} · ${durationText(end - run.startedAt)} so far` : `${stampText(run.startedAt, now)}–${clockText(end)}${zoneSuffix()} · took ${durationText(end - run.startedAt)}`
    push(`${SIZE_LABEL[run.size]} · ${when}`, 'dim')
    if (run.repo !== '') push(clip(run.repo, width), 'dim')
    const fix = fixRoundOf(run)
    if (fix > 0) push(`Fix round ${fix} in progress · last grade ${run.score}/100 FAIL`, 'bad')
    push(run.phases.map(p => `${STATE_MARK[p.state]} ${p.label}${elapsedOf(p, now) >= 1000 ? ` ${durationText(elapsedOf(p, now))}` : ''}${revisitText(p) === '' ? '' : ` ${revisitText(p)}`}`).join('  ─  '))
    if (run.endedAt === null && run.phases.length > 0) {
      const e = estimateOf(run, now)
      push(whereText(run, e), 'title')
      push(etaText(e, now), 'dim')
      const current = run.phases.find(p => p.state === 'active') ?? run.phases.find(p => p.state === 'failed')
      if (current !== undefined && current.note !== '') push(`Lead's note: ${clip(current.note, width - 14)}`, 'dim')
    }
  }
  push(`Cost ≈${costText(t.costUsd)} est.${run.id === '' ? '' : ` · lead ${costText(t.leadCostUsd)} · agents ${costText(t.agentCostUsd)}`} · tokens ${splitText(t.split, 'cache reads')}`, 'dim')
  const roles = roleCosts(view)
  if (roles.length > 1 && t.costUsd > 0) push(`By role: ${roleSharesText(roles)}`, 'dim')
  const { shown, hidden } = pickRows(rowsOf(view), 12)
  if (hidden.length > 0) push(`${hidden.length} earlier agent${hidden.length === 1 ? '' : 's'} not shown`, 'dim')
  for (const a of shown) {
    const mark = a.status === 'running' ? '◉' : a.status === 'done' ? '✓' : '✕'
    const name = (ROLE_LABEL[a.role] ?? clip(a.role, 12)).padEnd(10)
    const model = modelName(a.model).padEnd(11)
    const quiet = a.id === 'lead' ? 0 : quietMs(a, now)
    const stats = `${a.tools === undefined ? '' : `${a.tools} tool${a.tools === 1 ? '' : 's'} `}≈${costText(a.costUsd)} ${durationText((a.endedAt ?? now) - a.startedAt)}`
    const quietNote = quiet >= QUIET_MS ? ` ⚠ quiet ${ageText(quiet)}` : ''
    const what = a.status === 'running' ? `${a.activity}${quietNote}` : a.status === 'done' ? (a.outcome ?? (a.id === 'lead' ? a.activity.toLowerCase() : 'done')) : `stopped${a.outcome === undefined ? '' : ` · ${a.outcome}`}`
    const room = Math.max(10, width - 4 - name.length - model.length - stats.length - 4)
    const tone = a.status === 'running' ? (quiet >= STUCK_MS ? 'bad' : 'active') : a.status === 'done' ? 'normal' : 'bad'
    push(`${mark} ${name} ${model} ${clip(what, room).padEnd(room)}  ${stats}`, tone)
  }
  if (run.criteria.length > 0 || run.verdict !== null) {
    push(`Acceptance: ${acceptanceText(run)}`, run.verdict === 'pass' ? 'ok' : run.verdict === 'fail' ? 'bad' : 'dim')
    push(reviewText(run), 'dim')
    if ((run.grades ?? []).length > 0) push(`Grades: ${gradesText(run)}`, 'dim')
    for (const cr of run.criteria) {
      const state = stateOfCriterion(cr)
      const mark = state === 'pass' ? '✓' : state === 'fail' ? '✕' : state === 'blocked' ? '◷' : state === 'qa-pass' ? '·✓' : state === 'qa-fail' ? '·✕' : '○'
      const tone = state === 'pass' ? 'ok' : state === 'fail' || state === 'qa-fail' ? 'bad' : 'dim'
      const head = `  ${mark.padEnd(2)} ${cr.id} [${cr.verify}] `
      const wrapped = wrapCols(cr.text, Math.max(20, width - head.length))
      wrapped.forEach((w, i) => push(`${i === 0 ? head : ' '.repeat(head.length)}${w}`, tone))
      const said = cr.pass !== null ? `Grader: ${cr.evidence}` : cr.qa !== null ? `QA ${cr.qa}: ${cr.evidence}` : ''
      if (said !== '' && cr.evidence !== '') {
        const isBad = state === 'fail' || state === 'qa-fail' || state === 'blocked'
        for (const w of wrapCols(said, Math.max(20, width - head.length), isBad ? 3 : 1)) push(`${' '.repeat(head.length)}${w}`, 'dim')
      }
    }
    if (run.verdict === 'fail') for (const fix of run.fixes.slice(0, 6)) push(`  → ${clip(fix, width - 6)}`, 'bad')
  }
  if (run.artifacts.length > 0) {
    push('Artifacts', 'title')
    for (const a of run.artifacts.slice(-MAX_ARTIFACTS)) {
      push(`  ${artifactLabel(a).padEnd(14)} ${clockText(a.at)} ${(a.by === undefined ? '' : `by ${ROLE_LABEL[a.by] ?? a.by}`).padEnd(13)} ${clip(a.summary, Math.max(10, width - 34))}`, 'dim')
    }
  }
  if (run.dir !== '') push(run.dir.replace(/^\/Users\/[^/]+/, '~'), 'dim')
  return lines
}
