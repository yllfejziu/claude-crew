/** S: one role's job; M: build, check, grade; L: the full line-up with the user's approval of the brief. */
export type Size = 'S' | 'M' | 'L'

export type PhaseState = 'pending' | 'active' | 'done' | 'failed' | 'skipped'

/**
 * One stage of the run's rail. The timing fields are optional so runs saved before they existed still load:
 * `ms` is the time spent active in earlier visits, `startedAt` the start of the visit in progress, `visits` how
 * often it went active (a fix round sends build, review, QA and grade back through) and `round` the run's grade count
 * at the latest visit, so the board labels a revisit "fix N" only when it was a fix round.
 */
export type Phase = {
  id: string
  label: string
  state: PhaseState
  note: string
  startedAt?: number | null
  endedAt?: number | null
  ms?: number
  visits?: number
  round?: number
}

/** An acceptance criterion from the PM's brief, with what QA and the grader found. */
export type Criterion = {
  id: string
  text: string
  /** How it is checked: test, build, device or review. */
  verify: string
  qa: 'pass' | 'fail' | 'blocked' | null
  /** The grader's call; null until graded. */
  pass: boolean | null
  evidence: string
}

/** Verified review findings, by severity. */
export type Findings = { blocker: number; major: number; minor: number; nit: number }

/**
 * Tokens and cost spent by one loop. `tokens` is the sum of everything billed, cache reads included; the split
 * fields are optional (older saved runs lack them): `inTokens` is uncached input, `cacheWrite` input written to the
 * cache, `cacheRead` input read back from it.
 */
export type Spend = {
  tokens: number
  costUsd: number
  steps: number
  model: string
  inTokens?: number
  outTokens?: number
  cacheRead?: number
  cacheWrite?: number
  /** Tool calls seen. */
  tools?: number
  /** When it last called a tool or finished a step. */
  lastAt?: number
  /** Its latest tool call, in a few words. */
  activity?: string
}

/**
 * A deliverable a role submitted, saved in the run folder. `by` is the role that submitted it. `part` names one of
 * several submissions of a kind in the same round (a build stream, a design check), and a review carries its own
 * `findings` so the parts add up. `tree` is the git tree id of the checkout when a build or a grade was submitted,
 * taken by the tool itself. All are optional: runs saved before they existed still load.
 */
export type Artifact = { kind: string; path: string; summary: string; round: number; at: number; by?: string; part?: string; findings?: Findings; tree?: string }

/** A diff the tool wrote into the run folder: its path and the two tree (or commit) ids it runs between. */
export type DiffFile = { path: string; from: string; to: string }

/**
 * What the run knows about its checkout, resolved once at start_run. `base` is the commit the whole change is
 * measured from and `baseFrom` says where it came from ("origin/main", "main" or the ref the lead gave).
 * `problem` is why git could not be read; the run then goes on without tree ids or change files.
 */
export type RunGit = { checkout: string; base: string; baseFrom: string; startTree?: string; change?: DiffFile; fix?: DiffFile; problem?: string }

/** One grading, kept so the board can show the history of a fix loop. */
export type GradeRecord = { round: number; verdict: 'pass' | 'fail'; score: number; at: number }

/** The crew run the lead started with start_run; `id` is '' when none was started. */
export type Run = {
  id: string
  title: string
  size: Size
  task: string
  repo: string
  /** The run folder, outside every repo. */
  dir: string
  startedAt: number
  endedAt: number | null
  phases: Phase[]
  /** How many times the grader has graded. */
  round: number
  verdict: 'pass' | 'fail' | null
  score: number | null
  criteria: Criterion[]
  findings: Findings
  /** The grader's required fixes, most important first. */
  fixes: string[]
  /** Every grading so far, oldest first. */
  grades?: GradeRecord[]
  artifacts: Artifact[]
  /** The main session's spend while the run is open. */
  lead: Spend
  /** The checkout, its diff base and the change files; absent on runs saved before 1.0.0. */
  git?: RunGit
  /** The brief's goal in a sentence, and its Constraints list word for word, when the brief gave them. */
  goal?: string
  constraints?: string[]
}

export type AgentStatus = 'running' | 'done' | 'failed'

/** One subagent of the session, crew role or not, as the board shows it. */
export type AgentRun = {
  id: string
  /** The crew role (pm, developer, …) or the agent type (Explore, general-purpose, …). */
  role: string
  type: string
  description: string
  model: string
  status: AgentStatus
  startedAt: number
  endedAt: number | null
  tokens: number
  costUsd: number
  steps: number
  /** What it is doing now: its latest tool call, in a few words. */
  activity: string
  isCrew: boolean
  inTokens?: number
  outTokens?: number
  cacheRead?: number
  cacheWrite?: number
  /** Tool calls so far. */
  tools?: number
  /** When it last called a tool or finished a step; a running agent that stays quiet may be stuck. */
  lastAt?: number
  /** The first line of its final answer, once it finished. */
  outcome?: string
  /** The run's grading round when it started: 0 in the first pass, 1 in the first fix round. */
  round?: number
}

declare module 'claude-code' {
  interface PluginState {
    crew: {
      run: Shaped<Run>
      agents: Shaped<AgentRun[]>
      /** The clock the board draws durations against, ticked while anything runs. */
      now: number
      /** The run (or 'agents') whose band the user hid. */
      hidden: string
    }
  }
}
