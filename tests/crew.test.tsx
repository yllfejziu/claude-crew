import { expect, mock, test } from 'claude-code/testing'
import type { On } from 'claude-code'
import type { Engine } from 'claude-code/testing'

import {
  EMPTY_RUN,
  acted,
  activityOf,
  artifactLabel,
  artifactName,
  bandLine,
  boardDrawing,
  castOf,
  boardLines,
  boardSvg,
  costOf,
  criteriaCounts,
  elapsedOf,
  estimateOf,
  etaText,
  evidenceText,
  FACTS_MAX,
  factsText,
  findingsOf,
  finished,
  fullStamp,
  gradedTree,
  hasConstraintsSection,
  isTreeUnknown,
  idRanges,
  latestParts,
  latestTree,
  outcomeOf,
  parseSubmission,
  phaseSet,
  phaseForRole,
  pickRows,
  reportDebts,
  reviewText,
  acceptanceText,
  roleSharesText,
  runIdOf,
  setClock,
  spawned,
  splitOf,
  splitText,
  startRun,
  statusText,
  stepped,
  structuredOf,
  submitted,
  totals,
  widthOf,
  wrapPx,
  zoneSuffix,
  type Submission,
} from '../hooks/board'
import type { AgentRun, Run } from '../types'

const NOW = Date.parse('2026-11-04T14:00:00Z') // 15:00 in Kosova
// The tests read the clock in one fixed zone, whatever the computer's own is; the engine tests pass the same as options.
const ZONE = { timeZone: 'Europe/Skopje', timeLabel: 'Kosova' } as const
setClock(ZONE.timeZone, ZONE.timeLabel)
const USAGE = { input_tokens: 2_000, output_tokens: 1_000, cache_read_input_tokens: 50_000, cache_creation_input_tokens: 10_000 }

const sub = (input: Record<string, unknown>): Submission => {
  const parsed = parseSubmission(input)
  if (typeof parsed === 'string') throw new Error(parsed)
  return parsed
}

const feature = (): Run => startRun({ title: 'Dark mode in settings', size: 'L', task: 'Add dark mode', repo: 'acme/shop-app @ feat/dark', phases: [] }, NOW, '/Users/test/.claude/crew/runs/x', 'x')

test('a run gets its size line-up, an id stamped in Kosova time, and costs per model', () => {
  const run = feature()
  expect(run.phases.map(p => p.id)).toEqual(['brief', 'approve', 'design', 'build', 'check', 'grade'])
  expect(runIdOf('Dark mode: Settings!', NOW)).toBe('20261104-1500-dark-mode-settings')
  // Opus 5.5: 2K in at $4, 1K out at $20, 50K cache reads at $0.20, 10K cache writes at $8 (per million).
  expect(Math.round(costOf('claude-opus-5-5', USAGE) * 1e6)).toBe(118_000)
  // Sonnet 5.5: reads at $0.20 like Opus 5.5; Haiku 5.5 past a 100K-token prompt pays its long-prompt prices.
  expect(Math.round(costOf('claude-sonnet-5-5', USAGE) * 1e6)).toBe(4_000 + 10_000 + 10_000 + 40_000)
  expect(Math.round(costOf('claude-haiku-5-5', { ...USAGE, cache_read_input_tokens: 150_000 }) * 1e6)).toBe(1_000 + 2_500 + 7_500 + 10_000)
  expect(activityOf('Bash', { command: './gradlew :shared:allTests\necho done' })).toBe('$ ./gradlew :shared:allTests')
  expect(activityOf('mcp__crew__submit', { kind: 'review' })).toBe('Submitting the review')
  expect(activityOf('mcp__58cbbaa0__trelloReadCard', {})).toBe('trelloReadCard')
})

test('submissions are checked, and a brief, QA results, a review and a grade fill the board', () => {
  expect(parseSubmission({ kind: 'brief', summary: 's', markdown: '# Brief' })).toContain('criteria')
  expect(parseSubmission({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'maybe', score: 50 } })).toContain('verdict')
  expect(parseSubmission({ kind: 'poem', markdown: 'x' })).toContain('kind must be')

  const at = { path: '/r/brief.md', summary: '', round: 0, at: NOW }
  let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: '# Brief', criteria: [{ id: 'C1', text: 'Toggle in settings', verify: 'test' }, { id: 'C2', text: 'Follows the system', verify: 'device' }] }), { ...at, kind: 'brief' })
  run = submitted(run, sub({ kind: 'qa', summary: 's', markdown: 'qa', results: [{ id: 'C1', status: 'pass', evidence: 'SettingsTest ok' }, { id: 'C2', status: 'blocked', evidence: 'needs a phone' }] }), { ...at, kind: 'qa' })
  run = submitted(run, sub({ kind: 'review', summary: 's', markdown: 'r', findings: [{ severity: 'major', title: 'Leak', scenario: 'x → y' }, { severity: 'minor', title: 'Name', scenario: 'a', verified: false }] }), { ...at, kind: 'review' })
  expect(run.criteria.map(c => c.qa)).toEqual(['pass', 'blocked'])
  expect(run.findings).toEqual({ blocker: 0, major: 1, minor: 0, nit: 0 })

  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 72, criteria: [{ id: 'C1', pass: true, evidence: 'ok' }, { id: 'C2', pass: false, evidence: 'not wired' }], fixes: [{ title: 'Observe the system theme' }] } }), { ...at, kind: 'grade' })
  expect([run.verdict, run.score, run.round, run.fixes]).toEqual(['fail', 72, 1, ['Observe the system theme']])
  expect(run.phases.find(p => p.id === 'grade')?.state).toBe('failed')
  expect(run.criteria.map(c => c.pass)).toEqual([true, false])
})

test('roles starting move the rail, and a fix round goes back to build', () => {
  let run = phaseForRole(feature(), 'pm')
  expect(run.phases.map(p => p.state)).toEqual(['active', 'pending', 'pending', 'pending', 'pending', 'pending'])
  run = phaseForRole(phaseForRole(run, 'architect'), 'developer')
  expect(run.phases.map(p => p.state)).toEqual(['done', 'pending', 'done', 'active', 'pending', 'pending'])
  run = phaseForRole(phaseForRole(run, 'reviewer'), 'grader')
  expect(run.phases.map(p => p.state)).toEqual(['done', 'pending', 'done', 'done', 'done', 'active'])
  run = phaseForRole(run, 'developer')
  expect(run.phases.map(p => p.state)).toEqual(['done', 'pending', 'done', 'active', 'pending', 'pending'])
  expect(phaseForRole(EMPTY_RUN, 'developer')).toEqual(EMPTY_RUN)
})

test('the board draws the lead, each agent and the grade, in light and dark, inside the size limit', () => {
  let agents: AgentRun[] = []
  agents = spawned(agents, { id: 'a1', type: 'crew:developer', description: 'Developer: dark mode', model: 'claude-opus-5-5', at: NOW + 60_000 })
  agents = spawned(agents, { id: 'a2', type: 'Explore', description: 'Find theme code', model: 'claude-haiku-5-5', at: NOW + 70_000 })
  agents = stepped(agents, 'a1', 'claude-opus-5-5', USAGE)
  const run = phaseForRole({ ...feature(), lead: { tokens: 90_000, costUsd: 0.4, steps: 3, model: 'claude-opus-5-5' } }, 'developer')
  const view = { run, agents, now: NOW + 300_000 }
  const svg = boardSvg(view)
  expect(svg.startsWith('<svg')).toBe(true)
  expect(svg.length).toBeLessThan(131_072)
  for (const text of ['Dark mode in settings', 'Lead', 'Developer', 'Opus 5.5', 'Explore', 'prefers-color-scheme:dark', 'animateTransform']) {
    expect(svg).toContain(text)
  }
  // The lead marked no phase done, so the rail shows none done even with Build active.
  expect(bandLine(view)).toBe('Crew · Dark mode in settings · Build ▱▱▱▱▱▱ 0/6 · 2 working · 5m 00s · ≈$0.52')
  expect(boardLines(view, 100).some(l => l.text.includes('◉ Build'))).toBe(true)
  expect(bandLine({ run: EMPTY_RUN, agents: [], now: NOW })).toBe(null)
})

test('the estimate rests on phases that really finished, and says so; before that it says nothing', () => {
  const MIN = 60_000
  const fresh = estimateOf(feature(), NOW + 6_000)
  expect([fresh.step, fresh.total, fresh.label, fresh.isActive, fresh.after, fresh.leftMs, fresh.basis]).toEqual([1, 6, 'Brief', false, 5, null, 0])
  let run = feature()
  const move = (id: string, state: 'active' | 'done' | 'skipped', at: number) => {
    const next = phaseSet(run, id, state, '', at)
    if (typeof next === 'string') throw new Error(next)
    run = next
  }
  move('brief', 'active', NOW)
  // Brief running for 5 minutes: nothing has finished yet, so no estimate.
  expect(estimateOf(run, NOW + 5 * MIN).leftMs).toBe(null)
  expect(etaText(estimateOf(run, NOW + 5 * MIN), NOW + 5 * MIN)).toContain('No estimate yet')
  move('brief', 'done', NOW + 10 * MIN)
  move('approve', 'active', NOW + 10 * MIN)
  move('approve', 'done', NOW + 12 * MIN) // a person's wait: never part of the estimate
  move('design', 'skipped', NOW + 12 * MIN)
  move('build', 'active', NOW + 12 * MIN)
  const now = NOW + 30 * MIN
  // Brief: 10 min for weight 10 = 1 min per unit. Build (40) has run 18 of 40; check (20) and grade (12) are still to come: 54 min.
  const mid = estimateOf(run, now)
  expect([mid.step, mid.total, mid.label, mid.after, mid.done, mid.basis]).toEqual([3, 5, 'Build', 2, 2, 1])
  expect(Math.round((mid.leftMs ?? 0) / MIN)).toBe(54)
  expect(Math.round((mid.lowMs ?? 0) / MIN)).toBe(38)
  expect(Math.round((mid.highMs ?? 0) / MIN)).toBe(86)
  expect(etaText(mid, now)).toBe('Estimate: 40–85 min left, done ≈16:07–16:56 Kosova · from 1 finished phase')
  const svg = boardSvg({ run, agents: [], now })
  expect(svg).toContain('Step 3 of 5 · Build')
  expect(svg).toContain('from 1 finished phase')
  expect(svg).not.toContain('% done')
})

test('each phase keeps its own clock, across a fix round too', () => {
  const MIN = 60_000
  let run = feature()
  run = phaseForRole(run, 'developer', NOW)
  expect(elapsedOf(run.phases[3]!, NOW + 4 * MIN)).toBe(4 * MIN)
  run = phaseForRole(run, 'reviewer', NOW + 10 * MIN)
  expect([run.phases[3]?.state, elapsedOf(run.phases[3]!, NOW + 99 * MIN), run.phases[3]?.visits]).toEqual(['done', 10 * MIN, 1])
  run = phaseForRole(run, 'developer', NOW + 30 * MIN) // fix round: build goes active again, review goes back to pending
  expect([run.phases[3]?.state, run.phases[4]?.state, run.phases[3]?.visits]).toEqual(['active', 'pending', 2])
  expect(elapsedOf(run.phases[3]!, NOW + 33 * MIN)).toBe(13 * MIN)
  // Without a time only the state moves.
  const quiet = phaseSet(feature(), 'brief', 'active', '')
  expect(typeof quiet === 'string' ? 0 : elapsedOf(quiet.phases[0]!, NOW + MIN)).toBe(0)
})

test('a shell command shows its meaningful part, and the agent keeps what it reported', () => {
  expect(activityOf('Bash', { command: 'cd /Users/me/code/shop-app && ./gradlew :shared:allTests --tests "*CallEnd*"' })).toBe('$ ./gradlew :shared:allTests --tests "*CallEnd*"')
  expect(activityOf('Bash', { command: 'cd /a/b; export X=1\nFOO=1 cat /Users/me/Desktop/proj/src/app.ts | head' })).toBe('$ cat …/src/app.ts | head')
  expect(activityOf('Bash', { command: 'cd /only/this' })).toBe('$ cd /only/this')
  expect(activityOf('Grep', { pattern: 'ring', path: '/x/y/shared' })).toBe('Grep "ring" in shared')
  expect(outcomeOf('\n## Done\n- **Fixed** the `ring` sync\nmore')).toBe('Done')
  expect(outcomeOf('Fixed the ring sync; 3 tests added.\nSecond line')).toBe('Fixed the ring sync; 3 tests added.')

  let agents = spawned([], { id: 'a', type: 'crew:developer', description: 'Developer: ring', model: 'claude-opus-5-5', at: NOW, round: 1 })
  agents = acted(agents, 'a', 'Read x.kt', NOW + 5_000)
  agents = acted(agents, 'a', 'Edit x.kt', NOW + 9_000)
  agents = stepped(agents, 'a', 'claude-opus-5-5', USAGE, NOW + 10_000)
  agents = finished(agents, 'a', { isOk: true, at: NOW + 20_000, answer: 'Ring now follows the timer.' })
  expect([agents[0]?.tools, agents[0]?.lastAt, agents[0]?.outcome, agents[0]?.round]).toEqual([2, NOW + 20_000, 'Ring now follows the timer.', 1])
})

test('tokens are split into in, out and cache reads, never one mixed number', () => {
  let agents = spawned([], { id: 'a', type: 'crew:developer', description: '', model: 'claude-opus-5-5', at: NOW })
  agents = stepped(agents, 'a', 'claude-opus-5-5', USAGE)
  agents = stepped(agents, 'a', 'claude-opus-5-5', USAGE)
  const split = splitOf(agents[0]!)
  // Input counts what was sent fresh and what was written to the cache; reads from the cache are apart.
  expect([split.input, split.output, split.cached, split.total]).toEqual([24_000, 2_000, 100_000, 126_000])
  expect(splitText(split, 'cache reads')).toBe('in 24K · out 2K · cache reads 100K')
  // A run saved before the split existed shows its single total rather than zeros.
  expect(splitText(splitOf({ tokens: 979_000 }))).toBe('979K total, split unknown')
  const view = { run: { ...feature(), lead: { tokens: 100, costUsd: 1, steps: 1, model: 'claude-opus-5-5' } }, agents, now: NOW }
  expect(totals(view).leadCostUsd).toBe(1)
})

test('before a review or a grade exists the board says so, instead of zeros', () => {
  const run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'Toggle in settings', verify: 'test' }] }), { kind: 'brief', path: '/r/brief.md', summary: '', round: 0, at: NOW })
  expect(reviewText(run)).toBe('Review: not reviewed yet')
  const lines = boardLines({ run, agents: [], now: NOW + 1000 }, 100).map(l => l.text)
  expect(lines.some(l => l.includes('Acceptance: not graded yet'))).toBe(true)
  expect(lines.some(l => l.includes('0 blocker'))).toBe(false)
  const svg = boardSvg({ run, agents: [], now: NOW + 1000 })
  expect(svg).toContain('Review: not reviewed yet')
  expect(svg).toContain('not graded yet')
  expect(svg).not.toContain('>0 blocker')
  const reviewed = submitted(run, sub({ kind: 'review', summary: 'ok', markdown: 'r', findings: [] }), { kind: 'review', path: '/r/review.md', summary: 'ok', round: 0, at: NOW })
  expect(reviewText(reviewed)).toBe('Review: 0 blocker · 0 major · 0 minor')
  expect(artifactLabel({ kind: 'qa', path: '', summary: '', round: 1, at: 0 })).toBe('QA · fix 1')
})

const LONG_TITLE = 'Batch 1: calls that end by time (the ring, the timer and the summary screen), plus the reconnect banner'
const CRITERIA = [
  { id: 'C1', text: 'The root cause of each of the 6 observations is written down with the file and line where it happens, not only the symptom', verify: 'review' },
  { id: 'C2', text: 'Calls that end by time keep the ring in sync with the timer, including after the app returns from background', verify: 'test' },
  ...[3, 4, 5, 6, 7, 8, 9, 10].map(n => ({ id: `C${n}`, text: `Criterion number ${n} says something that is long enough to need a second line in the card`, verify: n % 2 === 0 ? 'build' : 'device' })),
]

/** The text of every <text> in order, tags and entities gone. */
const plain = (svg: string): string =>
  [...svg.matchAll(/<text[^>]*>(.*?)<\/text>/g)].map(m => (m[1] ?? '').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')).join(' | ')

/** A run like the live one: long title, ten criteria, QA done for some, a failed grade, a fix round going. */
function liveRun(): Run {
  const MIN = 60_000
  let run = startRun({ title: LONG_TITLE, size: 'M', task: 'x', repo: 'acme/shop-app @ fix/call-end', phases: [] }, NOW, '/Users/test/.claude/crew/runs/x', 'x')
  const at = { path: '/r/x.md', summary: 'One line about it', round: 0, at: NOW + MIN }
  run = submitted(run, sub({ kind: 'brief', summary: 'Ten criteria', markdown: 'b', criteria: CRITERIA }), { ...at, kind: 'brief', by: 'pm' })
  run = submitted(run, sub({ kind: 'qa', summary: 's', markdown: 'q', results: [{ id: 'C1', status: 'pass', evidence: 'read the root causes' }, { id: 'C2', status: 'blocked', evidence: 'needs a phone' }] }), { ...at, kind: 'qa', by: 'qa' })
  run = phaseForRole(run, 'developer', NOW)
  run = phaseForRole(run, 'grader', NOW + 20 * MIN)
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 64, criteria: [{ id: 'C1', pass: true, evidence: 'ok' }, { id: 'C2', pass: false, evidence: 'ring ignores the timer' }], fixes: [{ title: 'Observe the timer in the ring' }] } }), { ...at, kind: 'grade', round: 0, at: NOW + 25 * MIN, by: 'grader' })
  return phaseForRole(run, 'developer', NOW + 26 * MIN)
}

test('the board shows the whole title and every criterion, with how it is checked and what was found', () => {
  const run = liveRun()
  const view = { run, agents: [], now: NOW + 30 * 60_000 }
  const text = plain(boardSvg(view))
  expect(text).not.toContain('…')
  expect(text).toContain('reconnect banner') // the title wraps over lines, none of it cut
  for (const c of CRITERIA) expect(text).toContain(c.text.split(' ').slice(0, 4).join(' '))
  expect(text).toContain('The root cause of each of the 6 observations is | written down with the file and line where it | happens, not only the symptom')
  expect(text).not.toContain('more in the brief')
  for (const verify of ['review', 'test', 'build', 'device']) expect(text).toContain(verify)
  // QA's and the grader's words sit under their criterion.
  expect(text).toContain('Grader: ring ignores the timer')
  expect(text).toContain('Fix round 1 in progress · last grade 64/100 FAIL')
  expect(text).toContain('first try FAIL 64')
  expect(text).toContain('Review: not reviewed yet')
  // The terminal view too: every criterion, in full, wrapped.
  const lines = boardLines(view, 80).map(l => l.text)
  expect(lines.some(l => l.includes('Fix round 1 in progress'))).toBe(true)
  expect(lines.filter(l => /\[(test|build|device|review)\]/.test(l)).length).toBe(10)
  expect(lines.some(l => l.includes('symptom'))).toBe(true)
  expect(bandLine(view)).toContain('fix round 1 (last grade 64)')
})

test('the stage shows each agent as its role, the one at work bobbing under a bubble, and the grader holding the score', () => {
  const run = liveRun()
  let agents = spawned([], { id: 'r', type: 'crew:reviewer', description: 'Reviewer', model: 'claude-opus-5-5', at: NOW + 60_000 })
  agents = finished(agents, 'r', { isOk: true, at: NOW + 120_000, answer: 'No findings' })
  agents = spawned(agents, { id: 'g', type: 'crew:grader', description: 'Grader', model: 'claude-opus-5-5', at: NOW + 20 * 60_000 })
  agents = finished(agents, 'g', { isOk: true, at: NOW + 25 * 60_000, answer: 'FAIL 64' })
  agents = spawned(agents, { id: 'f', type: 'crew:developer', description: 'Developer: fix', model: 'claude-opus-5-5', at: NOW + 27 * 60_000, round: 1 })
  agents = acted(agents, 'f', 'Edit src/ring.kt', NOW + 29 * 60_000)
  const svg = boardSvg({ run, agents, now: NOW + 30 * 60_000 })
  // One symbol per figure on the board, each placed with <use>; the developer at work bobs.
  for (const role of ['lead', 'reviewer', 'grader', 'developer', 'pm', 'qa']) expect(svg).toContain(`<symbol id="crewAv-${role}"`)
  expect(svg).toContain('href="#crewAv-developer"')
  expect(svg).toContain('type="translate" values="0 0;0 -4;0 0"')
  const text = plain(svg)
  expect(text).toContain('Edit src/ring.kt') // the bubble
  expect(text).toContain('| 64 |') // the grader's sign
  expect(text).toContain('Not ready: C2 failed, being fixed')
  expect(text).toContain('THE STORY SO FAR')
  // The story runs newest first: the grade before the brief.
  expect(text.indexOf('Grade · first try')).toBeLessThan(text.indexOf('Brief'))
  // A role that ran twice stands on the stage once, with the cost of both visits.
  const cast = castOf([...agents, { ...agents[2]!, id: 'f0', status: 'done', costUsd: 0.5, startedAt: NOW }])
  expect(cast.map(a => a.role)).toEqual(['reviewer', 'grader', 'developer'])
  expect(cast[2]?.id).toBe('f')
  expect(Math.abs((cast[2]?.costUsd ?? 0) - ((agents[2]?.costUsd ?? 0) + 0.5)) < 1e-9).toBe(true)
  // Every criterion has a QA and a Grade cell: two cells a row.
  expect(svg.match(/<g><title>C\d+ \[/g)?.length).toBe(10)
})

test('a grade on code that has changed since says so', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'Works', verify: 'test' }] }), { ...at, kind: 'brief' })
  run = submitted(run, sub({ kind: 'build', summary: 's', markdown: 'b' }), { ...at, kind: 'build', tree: 'a'.repeat(40) })
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 60, criteria: [{ id: 'C1', pass: false, evidence: 'no' }], fixes: [] } }), { ...at, kind: 'grade', tree: 'a'.repeat(40) })
  expect(plain(boardSvg({ run, agents: [], now: NOW }))).not.toContain('Code changed since this grade')
  run = submitted(run, sub({ kind: 'build', summary: 's', markdown: 'b' }), { ...at, kind: 'build', round: 1, tree: 'b'.repeat(40) })
  expect(plain(boardSvg({ run, agents: [], now: NOW }))).toContain('Code changed since this grade (aaaaaaa → bbbbbbb)')
})

test('no text of the drawing runs past the 460 px width', () => {
  const run = liveRun()
  let agents = spawned([], { id: 'a1', type: 'crew:developer', description: 'Developer: a very long description of the batch of work the lead asked this developer to do in this round', model: 'claude-opus-5-5', at: NOW + 60_000, round: 1 })
  agents = acted(agents, 'a1', '$ ./gradlew :shared:allTests --tests "*CallEndByTimeRingSynchronizationTest*" --info --stacktrace --console=plain', NOW + 70_000)
  agents = stepped(agents, 'a1', 'claude-opus-5-5', { input_tokens: 1_200_000, output_tokens: 190_000, cache_read_input_tokens: 15_000_000, cache_creation_input_tokens: 300_000 }, NOW + 70_000)
  agents = spawned(agents, { id: 'a2', type: 'crew:reviewer', description: 'Reviewer', model: 'claude-opus-5-5', at: NOW + 65_000 })
  agents = finished(agents, 'a2', { isOk: true, at: NOW + 600_000, answer: 'Reviewed the whole diff of batch 1 and found nothing that blocks, but the timer listener in CallViewModel leaks when the call is ended by time' })
  for (const view of [{ run, agents, now: NOW + 30 * 60_000 }, { run: EMPTY_RUN, agents, now: NOW + 600_000 }]) {
    const svg = boardSvg(view)
    expect(svg.length).toBeLessThan(131_072)
    for (const m of svg.matchAll(/<text x="([\d.]+)"[^>]*?class="([^"]*)" font-size="([\d.]+)"([^>]*)>([^<]*)<\/text>/g)) {
      const [, x, cls, size, rest, body] = m
      const w = widthOf((body ?? '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"'), Number(size), { mono: (cls ?? '').includes('mono'), bold: /font-weight="[67]/.test(rest ?? '') })
      const [lo, hi] = (rest ?? '').includes('text-anchor="end"') ? [Number(x) - w, Number(x)] : (rest ?? '').includes('middle') ? [Number(x) - w / 2, Number(x) + w / 2] : [Number(x), Number(x) + w]
      expect(lo >= 0 && hi <= 460).toBe(true)
    }
  }
})

test('a silent agent is flagged, the newest agents are never the ones hidden, and the band says so', () => {
  const MIN = 60_000
  let agents = spawned([], { id: 'q', type: 'crew:developer', description: 'Developer', model: 'claude-opus-5-5', at: NOW })
  agents = acted(agents, 'q', 'Read a.kt', NOW + MIN)
  const run = phaseForRole(feature(), 'developer', NOW)
  expect(bandLine({ run, agents, now: NOW + 3 * MIN })).not.toContain('⚠')
  expect(bandLine({ run, agents, now: NOW + 8 * MIN })).toContain('⚠ quiet 7m')
  expect(plain(boardSvg({ run, agents, now: NOW + 8 * MIN }))).toContain('may be stuck')
  const many = Array.from({ length: 20 }, (_, i) => ({ ...agents[0]!, id: `m${i}`, startedAt: NOW + i, status: i === 2 ? ('running' as const) : ('done' as const) }))
  const { shown, hidden } = pickRows(many, 5)
  expect(shown.map(a => a.id)).toEqual(['m2', 'm16', 'm17', 'm18', 'm19'])
  expect(hidden.length).toBe(15)
})

test('wrapping measures width, breaks long words and ends in an ellipsis only past the last line', () => {
  expect(wrapPx('one two three', 11, 1000, 2)).toEqual(['one two three'])
  const lines = wrapPx('the root cause of each of the six observations is written down in full', 11.5, 120, 9)
  expect(lines.length).toBeGreaterThan(2)
  expect(lines.every(l => widthOf(l, 11.5) <= 120)).toBe(true)
  expect(lines.join(' ')).toBe('the root cause of each of the six observations is written down in full')
  const cut = wrapPx('aaa bbb ccc ddd eee fff ggg hhh', 11, 40, 2)
  expect(cut.length).toBe(2)
  expect(cut[1]?.endsWith('…')).toBe(true)
  expect(wrapPx('x'.repeat(60), 11, 80, 9).every(l => widthOf(l, 11) <= 80)).toBe(true)
})

test('runs saved before the change, or running while it loaded, still read true', () => {
  // Old shape: no timings, no split, no tools, no outcome; an active phase without a start.
  const old: Run = {
    ...feature(),
    phases: feature().phases.map((p, i) => ({ id: p.id, label: p.label, state: i < 3 ? 'done' : i === 3 ? 'active' : 'pending', note: '' })),
    lead: { tokens: 12_000_000, costUsd: 3, steps: 40, model: 'claude-opus-5-5' },
  }
  const oldAgent: AgentRun = { id: 'o', role: 'developer', type: 'crew:developer', description: 'Developer: x', model: 'claude-opus-5-5', status: 'running', startedAt: NOW, endedAt: null, tokens: 979_000, costUsd: 1, steps: 9, activity: 'Edit a.kt', isCrew: true }
  const view = { run: old, agents: [oldAgent], now: NOW + 30 * 60_000 }
  let text = plain(boardSvg(view))
  expect(text).toContain('12M total, split unknown')
  expect(text).not.toContain('tokens tokens')
  expect(text).not.toContain('total tokens')
  expect(text).not.toContain('just started')
  expect(text).toContain('979K total, split unknown')
  expect(estimateOf(old, view.now).leftMs).toBe(null)
  expect(bandLine(view)).toContain('Build')
  expect(boardLines(view, 100).some(l => l.text.includes('13M total, split unknown'))).toBe(true)

  // Mid-upgrade: one step counted after the update leaves a split far below the total, so it is not shown as a split.
  const stepAfter = stepped([oldAgent], 'o', 'claude-opus-5-5', { input_tokens: 110, output_tokens: 500, cache_read_input_tokens: 20_000, cache_creation_input_tokens: 0 })[0]!
  expect(splitOf(stepAfter).isKnown).toBe(false)
  expect(splitText(splitOf(stepAfter))).toBe('1.0M total, split unknown')
  const lead = { ...old.lead, ...{ inTokens: 110, outTokens: 500, cacheRead: 20_000, cacheWrite: 0, tokens: 12_020_610 } }
  text = plain(boardSvg({ run: { ...old, lead }, agents: [stepAfter], now: NOW + 31 * 60_000 }))
  expect(text).not.toContain('in 110')
  // A split that adds up to the total is shown as one.
  expect(splitOf({ tokens: 630, inTokens: 100, outTokens: 30, cacheRead: 400, cacheWrite: 100 }).isKnown).toBe(true)
  // With no run open there is no "lead" cost to show (the main session is not tracked outside a run).
  expect(plain(boardSvg({ run: EMPTY_RUN, agents: [oldAgent], now: NOW }))).not.toContain('lead $')
  expect(boardLines({ run: EMPTY_RUN, agents: [oldAgent], now: NOW }, 100).some(l => l.text.includes('lead $'))).toBe(false)
})

test('a very wide verify string or an unbroken word never hangs the wrap', () => {
  expect(wrapPx('a', 11.5, 3, 8)).toEqual(['a'])
  expect(wrapPx('abc', 11.5, 1, 8).join('')).toBe('abc')
  expect(wrapPx('x'.repeat(300), 11.5, 90, 8).length).toBeGreaterThan(1)
  expect(wrapPx('', 11, 50, 3)).toEqual([])
  const run = submitted(
    feature(),
    sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: `${'unbroken'.repeat(30)} and more words`, verify: 'v'.repeat(85) }, { id: 'C2', text: 'Short one', verify: 'test' }] }),
    { kind: 'brief', path: '/r/brief.md', summary: '', round: 0, at: NOW },
  )
  const svg = boardSvg({ run, agents: [], now: NOW + 1000 })
  expect(plain(svg)).toContain('Short one')
  expect(svg.length).toBeLessThan(131_072)
})

test('QA-checked counts only what QA reported, never the grader', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'One', verify: 'test' }, { id: 'C2', text: 'Two', verify: 'test' }, { id: 'C3', text: 'Three', verify: 'device' }] }), { ...at, kind: 'brief' })
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 50, criteria: [{ id: 'C1', pass: true, evidence: 'ok' }, { id: 'C2', pass: false, evidence: 'no' }], fixes: [] } }), { ...at, kind: 'grade' })
  expect(criteriaCounts(run).qaChecked).toBe(0)
  expect(plain(boardSvg({ run, agents: [], now: NOW }))).toContain('1 of 3 passed · 1 failed · 0 QA-checked')
  run = submitted(run, sub({ kind: 'qa', summary: 's', markdown: 'q', results: [{ id: 'C1', status: 'pass', evidence: 'ok' }, { id: 'C3', status: 'blocked', evidence: 'phone' }] }), { ...at, kind: 'qa' })
  expect(criteriaCounts(run)).toEqual({ total: 3, passed: 1, failed: 1, qaChecked: 1, blocked: 1, open: 0 })
})

test('one round scheme everywhere: first try, then fix 1, fix 2; and artifacts say who made them', () => {
  const run = liveRun()
  const agents = spawned([], { id: 'f', type: 'crew:developer', description: 'Developer: fix', model: 'claude-opus-5-5', at: NOW + 27 * 60_000, round: run.round })
  const text = plain(boardSvg({ run, agents, now: NOW + 30 * 60_000 }))
  expect(text).toContain('Fix round 1 in progress')
  expect(text).toContain('fix 1') // the chip, the rail's second visit and the grade history all say fix 1
  expect(text).toContain('first try FAIL 64')
  expect(text).not.toMatch(/\br[0-9]\b/)
  expect(text).not.toMatch(/Build r2|Review r2/)
  expect(text).toContain('by PM')
  expect(text).not.toMatch(/\d\d:\d\d · PM/)
  expect(artifactLabel({ kind: 'build', path: '', summary: '', round: 2, at: 0 })).toBe('Build · fix 2')
  const lines = boardLines({ run, agents, now: NOW + 30 * 60_000 }, 100).map(l => l.text).join('\n')
  expect(lines).toContain('by PM')
  expect(lines).toContain('first try FAIL 64')
})

test('forty long criteria with a crowd of agents stay inside the Svg limit, and past it the rest collapse into a counted line', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  const build = (count: number): Run => {
    const many = Array.from({ length: count }, (_, i) => ({ id: `C${i + 1}`, text: `Criterion ${i + 1}: ${'the quick brown fox jumps over the lazy dog and keeps going '.repeat(8)}`, verify: 'review' }))
    let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: many }), { ...at, kind: 'brief' })
    run = submitted(run, sub({ kind: 'qa', summary: 's', markdown: 'q', results: many.map(c => ({ id: c.id, status: 'fail', evidence: `QA long evidence about ${c.id}: ${'details '.repeat(40)}` })) }), { ...at, kind: 'qa' })
    return submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 55, criteria: many.map((c, i) => ({ id: c.id, pass: i % 4 === 0, evidence: `Grader long evidence for ${c.id}: ${'more '.repeat(60)}` })), fixes: [] } }), { ...at, kind: 'grade' })
  }
  let crowd: AgentRun[] = []
  for (let i = 0; i < 12; i++) {
    crowd = spawned(crowd, { id: `g${i}`, type: 'crew:qa', description: `QA: pass ${i}`, model: 'claude-sonnet-5-5', at: NOW + i })
    crowd = finished(crowd, `g${i}`, { isOk: true, at: NOW + 1000, answer: `${'Checked the whole thing and wrote it all down. '.repeat(6)}` })
  }
  for (const [count, mustCollapse] of [[40, null], [100, true], [400, true]] as const) {
    const drawing = boardDrawing({ run: build(count), agents: crowd, now: NOW + 60_000 })
    expect(drawing.svg.length).toBeLessThan(131_072)
    const nodes = plain(drawing.svg).split(' | ')
    const drawn = nodes.filter(n => /^C\d+$/.test(n)).length
    const more = Number(/^\+(\d+) more: /.exec(nodes.find(n => /^\+\d+ more: /.test(n)) ?? '')?.[1] ?? 0)
    // Every criterion is either drawn in full or counted in the collapsed line, with its pass / fail counts.
    expect(drawn + more).toBe(count)
    if (mustCollapse !== null) expect(more > 0).toBe(mustCollapse)
    if (more > 0) expect(nodes.some(n => /\d+ passed/.test(n))).toBe(true)
    expect(nodes.join(' ')).not.toContain('more in the brief')
  }
  // A short list is untouched.
  expect(plain(boardSvg({ run: liveRun(), agents: [], now: NOW + 30 * 60_000 }))).not.toMatch(/\+\d+ more:/)
})

test('runs of ids read short', () => {
  expect(idRanges(['C1', 'C2', 'C3', 'C7', 'C9', 'C10', 'C11', 'C12'])).toBe('C1–C3, C7, C9–C12')
  expect(idRanges(['a', 'b'])).toBe('a, b')
})

test('long evidence does not slow the drawing: shortening is linear', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  const ids = Array.from({ length: 12 }, (_, i) => `C${i + 1}`)
  let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: ids.map(id => ({ id, text: `Criterion ${id} that is long enough to wrap onto a second line of the card`, verify: 'test' })) }), { ...at, kind: 'brief' })
  const evidence = (id: string) => `Output of ${id}: ${'FAILED test_something_long (assertion mismatch) '.repeat(70)}`.slice(0, 3_000)
  run = submitted(run, sub({ kind: 'qa', summary: 's', markdown: 'q', results: ids.map(id => ({ id, status: 'fail', evidence: evidence(id) })) }), { ...at, kind: 'qa' })
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 40, criteria: ids.map(id => ({ id, pass: false, evidence: evidence(id) })), fixes: [] } }), { ...at, kind: 'grade' })
  const view = { run, agents: [], now: NOW + 60_000 }
  boardDrawing(view) // warm up
  const t0 = performance.now()
  const drawing = boardDrawing(view)
  const took = performance.now() - t0
  expect(took).toBeLessThan(100)
  expect(drawing.svg.length).toBeLessThan(131_072)
  expect(plain(drawing.svg)).toContain('Grader: Output of C1:')
  // The cut itself: a 5,000-char tail and an unbroken 5,000-char word both wrap in a blink and end in an ellipsis.
  const t1 = performance.now()
  const prose = wrapPx('word '.repeat(1_000), 10, 300, 3)
  const unbroken = wrapPx('x'.repeat(5_000), 10, 300, 3)
  expect(performance.now() - t1).toBeLessThan(50)
  expect(prose.length).toBe(3)
  expect(prose[2]?.endsWith('…')).toBe(true)
  expect(unbroken[2]?.endsWith('…')).toBe(true)
  expect(unbroken.every(l => widthOf(l, 10) <= 300)).toBe(true)
})

test('a phase sent back before any grade is not called a fix; one sent back in a fix round is', () => {
  const MIN = 60_000
  let run = feature()
  run = phaseForRole(run, 'pm', NOW)
  run = phaseForRole(run, 'architect', NOW + 5 * MIN)
  // Changes asked for at the approval gate: the PM redoes the brief, the gate comes round again.
  run = phaseForRole(run, 'pm', NOW + 10 * MIN)
  run = phaseForRole(run, 'architect', NOW + 15 * MIN)
  run = phaseForRole(run, 'developer', NOW + 20 * MIN)
  expect([run.phases[0]?.visits, run.phases[2]?.visits, run.phases[3]?.visits]).toEqual([2, 2, 1])
  expect(run.round).toBe(0)
  let view = { run, agents: [], now: NOW + 25 * MIN }
  expect(plain(boardSvg(view))).not.toContain('fix 1')
  expect(boardLines(view, 100).map(l => l.text).join('\n')).not.toMatch(/\bfix [0-9]/)
  expect(boardLines(view, 100).some(l => l.text.includes('● Brief'))).toBe(true)
  // A failed grade, then the developer goes round again: build is a fix visit now.
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 50, criteria: [], fixes: [{ title: 'Fix it' }] } }), { kind: 'grade', path: '/r/g.md', summary: '', round: 0, at: NOW + 40 * MIN })
  run = phaseForRole(run, 'developer', NOW + 41 * MIN)
  view = { run, agents: [], now: NOW + 45 * MIN }
  expect(run.phases[3]?.round).toBe(1)
  expect(plain(boardSvg(view))).toContain('fix 1')
  expect(boardLines(view, 100).some(l => /Build .*fix 1/.test(l.text))).toBe(true)
  // The brief, untouched in the fix round, keeps its first-try label (none).
  expect(boardLines(view, 100).some(l => /Brief [^─]*fix/.test(l.text))).toBe(false)
})

/** The crew's own tools are registered at session start, so the typed list of tool names does not carry them. */
const crewTool = ($: Engine, input: Record<string, unknown>) => $.tool.call(input as never)

type Ran = { exitCode: number; stdout: string; stderr: string }
type Call = { argv: readonly string[]; cwd: string | undefined; env: Record<string, string> }

/**
 * An engine that stores what the crew writes, opens panes and starts agents. Commands are recorded; without a
 * `git` of its own the world has no repository (git answers as it does outside one), so the run goes on without
 * tree ids, as a run saved before they existed does.
 */
function world(on: On, git?: (args: readonly string[], call: Call) => Ran | undefined) {
  const files = new Map<string, string>()
  const calls: Call[] = []
  on('process.run', (_$, e) => {
    const call: Call = { argv: e.argv, cwd: e.init?.cwd, env: e.init?.env ?? {} }
    calls.push(call)
    const ran: Ran = e.argv[0] !== 'git' ? { exitCode: 0, stdout: '', stderr: '' } : git?.(e.argv.slice(1), call) ?? { exitCode: 128, stdout: '', stderr: 'fatal: not a git repository (or any of the parent directories): .git' }
    return { value: { ...ran, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  const opened: string[] = []
  const prompts: string[] = []
  const clock = mock.clock(on, { now: NOW })
  on('session.start', (_$, e) => ({ cwd: e.cwd }))
  on('command.register', (_$, e) => ({ value: { command: e.name } }))
  on('tool.register', (_$, e) => ({ value: { tool: `mcp__crew__${e.name}` } }))
  on('env.get', () => ({ value: '/Users/test' }))
  on('fs.write', (_$, e) => {
    files.set(e.path, e.text)
    return { value: undefined }
  })
  on('fs.read', (_$, e) => {
    const text = files.get(e.path)
    if (text === undefined) throw new Error(`No file ${e.path}`)
    return { value: text }
  })
  on('ui.open', (_$, e) => {
    opened.push(e.id)
    return { value: { isPlaced: true } }
  })
  on('ui.panes', () => ({ value: [] }))
  on('agent.spawn', (_$, e) => {
    prompts.push(e.prompt)
    return { model: e.subagentType === 'crew:qa' ? 'claude-sonnet-5-5' : 'claude-opus-5-5', agentId: `id-${e.subagentType}` }
  })
  on('turn.complete', (_$, e) => ({ text: e.answer }))
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  return { files, opened, clock, prompts, calls }
}

const BASE = 'b'.repeat(40)
const OTHER_BASE = 'c'.repeat(40)
const tree = (n: number): string => String(n).repeat(40)

/**
 * A world with a repository at /repo. `repo.tree` is the tree id the code has now (a test changes it to edit the
 * code); a diff "writes" a file that names its two ids. `repo.hangs` and `repo.addFails` set up
 * the failures.
 */
function gitWorld(on: On) {
  const repo = { tree: tree(1), hangs: false, addFails: false }
  const seen = world(on, (args, call) => {
    const ok = (stdout = ''): Ran => ({ exitCode: 0, stdout: `${stdout}\n`, stderr: '' })
    const no: Ran = { exitCode: 1, stdout: '', stderr: '' }
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return ok('/repo')
    if (args[0] === 'rev-parse' && args.includes('--end-of-options')) return args.at(-1) === 'release^{commit}' ? ok(OTHER_BASE) : args.at(-1) === 'origin/main^{commit}' ? ok(BASE) : no
    if (args[0] === 'rev-parse' && args[1] === '--git-path') return ok(`.git/index\n.git/${args[4] ?? ''}`)
    if (args[0] === 'rev-parse' && String(args.at(-1)).endsWith('^{tree}')) return ok(tree(0))
    if (args[0] === 'add') {
      if (repo.hangs) throw new Error('The command timed out')
      // git warns before it fails: the reason is the failure, not the first line.
      if (repo.addFails) return { exitCode: 128, stdout: '', stderr: "warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it\nerror: open(\"secret/key\"): Permission denied\nfatal: adding files failed\n" }
      return ok()
    }
    if (args[0] === 'write-tree') return ok(repo.tree)
    if (args[0] === 'diff') {
      const out = args.find(a => a.startsWith('--output='))?.slice('--output='.length) ?? ''
      seen.files.set(out, `diff ${args.at(-2)} ${args.at(-1)} in ${call.cwd}`)
      return ok()
    }
    return undefined
  })
  return { ...seen, repo }
}

const spawnRole = ($: Engine, role: string, prompt: string, more: Record<string, unknown> = {}) =>
  $.agent.spawn({ prompt, description: role, subagentType: role, tool_use_id: `s-${role}`, provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: false, fork: false, ...more })

const PANE = { plugin: 'crew', component: 'Pane', requestId: 'crew-board', props: { title: 'Crew', isFocused: false, bodyColumns: 90, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } } as const
const BAND = { plugin: 'crew', component: 'AbovePrompt', requestId: 'band', props: { hasSurvey: false, isWorking: true, maxRows: 8, bodyColumns: 120, scroll: { offset: 0, bodyRows: 8 }, view: {} } } as const

test('the lead starts a run, roles submit through the crew tools, and the board and band follow', { options: ZONE }, async ($, on) => {
  const { files, opened } = world(on)
  const started = await crewTool($, { tool: 'mcp__crew__start_run', tool_use_id: 't1', title: 'Dark mode in settings', size: 'M', task: 'Add dark mode', repo: 'shop-app @ feat/dark' })
  expect(String(started.result)).toContain('Run 20261104-1500-dark-mode-in-settings started')
  expect(opened).toEqual(['crew-board'])
  const dir = '/Users/test/.claude/crew/runs/20261104-1500-dark-mode-in-settings'
  expect(files.get(`${dir}/task.md`)).toContain('Add dark mode')

  const spawn = await $.agent.spawn({
    prompt: 'Implement it',
    description: 'Developer: dark mode',
    subagentType: 'crew:developer',
    tool_use_id: 's1',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
  })
  expect(spawn.agentId).toBe('id-crew:developer')

  const brief = await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't2', kind: 'brief', summary: 'Two criteria', markdown: '# Brief', criteria: [{ id: 'C1', text: 'Toggle', verify: 'test' }] })
  expect(String(brief.result)).toBe(`Saved the brief to ${dir}/brief.md.`)
  expect(files.get(`${dir}/brief.md`)).toContain('<!-- brief by lead · 4 Nov 2026 at 15:00 (Kosova time) -->')
  const read = await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't3', kind: 'brief' })
  expect(String(read.result)).toContain('# Brief')
  expect(String(read.result)).toContain('"C1"')
  const bad = await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't4', kind: 'qa', summary: 's', markdown: 'qa' })
  expect(String(bad.result)).toContain('results')

  await $.turn.complete({ answer: 'Done.', durationMs: 1000, isAborted: false, turnId: 'd1', reason: 'answer', agentId: 'id-crew:developer', usage: { ...USAGE, model: 'claude-opus-5-5' } })

  const band = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect((await band.find({ type: 'Text', text: /Crew · Dark mode in settings/ }))?.text).toContain('Build')
  expect(await band.find({ type: 'Text', text: /engine/ })).toBeDefined()
  await band.press({ key: 'hide' })
  await band.unmount()
  const hidden = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await hidden.find({ key: 'board' })).toBe(undefined)
  await hidden.unmount()

  const desktop = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(await desktop.find({ type: 'Svg' })).toBeDefined()
  await desktop.unmount()
  const terminal = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect((await terminal.find({ type: 'Text', text: /Developer/ }))?.text).toContain('Done.')
  await terminal.unmount()
})

test('the clock follows the zone option, falls back to the computer\'s zone for an unknown name, and shows a label only when given', () => {
  setClock('Europe/Skopje', 'Kosova')
  expect(runIdOf('Dark mode', NOW)).toBe('20261104-1500-dark-mode')
  expect(fullStamp(NOW)).toBe('4 Nov 2026 at 15:00 (Kosova time)')
  expect(zoneSuffix()).toBe(' Kosova')
  setClock('America/New_York', '')
  expect(runIdOf('Dark mode', NOW)).toBe('20261104-0900-dark-mode')
  expect(fullStamp(NOW)).toBe('4 Nov 2026 at 09:00')
  expect(zoneSuffix()).toBe('')
  // An unknown zone is not an error and never reaches a file name: the computer's own zone is used.
  setClock('Not/AZone', '')
  expect(runIdOf('Dark mode', NOW)).toMatch(/^202611\d\d-\d{4}-dark-mode$/)
  setClock('', '')
  expect(fullStamp(NOW)).toMatch(/^\d+ Nov 2026 at \d\d:\d\d$/)
  setClock(ZONE.timeZone, ZONE.timeLabel)
})

test('parallel streams and a design check keep their own artifacts, and their review findings add up', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  let run = startRun({ title: 'Two streams', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  const ios = sub({ kind: 'build', part: 'iOS App', summary: 's', markdown: 'ios' })
  expect(ios.part).toBe('ios-app')
  expect(artifactName(run, 'build', ios.part)).toBe('build-ios-app')
  expect(artifactName(run, 'build')).toBe('build')
  run = submitted(run, ios, { ...at, kind: 'build', part: ios.part })
  run = submitted(run, sub({ kind: 'build', part: 'backend', summary: 's', markdown: 'be' }), { ...at, kind: 'build', part: 'backend' })
  expect(latestParts(run, 'build').map(a => a.part)).toEqual(['ios-app', 'backend'])
  expect(artifactLabel(latestParts(run, 'build')[0]!)).toBe('Build · ios-app')

  const finding = (severity: string) => ({ severity, title: 't', scenario: 's' })
  run = submitted(run, sub({ kind: 'review', summary: 's', markdown: 'code', findings: [finding('major')] }), { ...at, kind: 'review' })
  run = submitted(run, sub({ kind: 'review', part: 'design', summary: 's', markdown: 'design', findings: [finding('blocker'), finding('minor')] }), { ...at, kind: 'review', part: 'design' })
  expect(run.findings).toEqual({ blocker: 1, major: 1, minor: 1, nit: 0 })
  // The same part again replaces only itself.
  run = submitted(run, sub({ kind: 'review', part: 'design', summary: 's', markdown: 'design 2', findings: [finding('minor')] }), { ...at, kind: 'review', part: 'design' })
  expect(run.findings).toEqual({ blocker: 0, major: 1, minor: 1, nit: 0 })

  // A fix round: the files carry the round. The code review run again replaces only itself: the design check
  // nobody ran again still counts.
  const failed = sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 70, criteria: [], fixes: [] } })
  run = submitted(run, failed, { ...at, kind: 'grade' })
  expect(artifactName(run, 'build', 'backend')).toBe('build-backend-r2')
  run = submitted(run, sub({ kind: 'review', summary: 's', markdown: 'again', findings: [] }), { ...at, kind: 'review', round: 1 })
  expect(latestParts(run, 'review').map(a => [a.part ?? '', a.round])).toEqual([['design', 0], ['', 1]])
  expect(run.findings).toEqual({ blocker: 0, major: 0, minor: 1, nit: 0 })
  expect(artifactLabel({ ...at, kind: 'build', part: 'backend', round: 1 })).toBe('Build · backend · fix 1')
  // The other way round: the design check alone runs again, and the code review's major stays open.
  let other = startRun({ title: 'Other', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  other = submitted(other, sub({ kind: 'review', summary: 's', markdown: 'code', findings: [finding('major')] }), { ...at, kind: 'review' })
  other = submitted(other, sub({ kind: 'review', part: 'design', summary: 's', markdown: 'd', findings: [finding('blocker')] }), { ...at, kind: 'review', part: 'design' })
  other = submitted(other, failed, { ...at, kind: 'grade' })
  other = submitted(other, sub({ kind: 'review', part: 'design', summary: 's', markdown: 'd2', findings: [] }), { ...at, kind: 'review', part: 'design', round: 1 })
  expect(other.findings).toEqual({ blocker: 0, major: 1, minor: 0, nit: 0 })
  // Builds do change shape: one developer on the merged code in a fix round replaces the streams' builds.
  run = submitted(run, sub({ kind: 'build', summary: 's', markdown: 'merged fix' }), { ...at, kind: 'build', round: 1 })
  expect(latestParts(run, 'build').map(a => [a.part ?? '', a.round])).toEqual([['', 1]])
  // A run saved before the count rode on the artifact keeps its count when a design check joins it.
  const old: Run = { ...EMPTY_RUN, findings: { blocker: 1, major: 2, minor: 0, nit: 0 }, artifacts: [{ ...at, kind: 'review' }] }
  expect(latestParts(old, 'review').length).toBe(1)
  const joined = submitted(old, sub({ kind: 'review', part: 'design', summary: 's', markdown: 'd', findings: [finding('minor')] }), { ...at, kind: 'review', part: 'design' })
  expect(joined.findings).toEqual({ blocker: 1, major: 2, minor: 1, nit: 0 })
})

test('a design check stays in the check phase, a re-review that was skipped reads as done, and a passed re-grade closes the count', () => {
  const MIN = 60_000
  const state = (r: Run, id: string) => r.phases.find(p => p.id === id)?.state
  let run = phaseForRole(feature(), 'designer', NOW)
  expect(state(run, 'design')).toBe('active')
  run = phaseForRole(run, 'developer', NOW + 10 * MIN)
  run = phaseForRole(run, 'qa', NOW + 30 * MIN)
  run = phaseForRole(run, 'designer', NOW + 40 * MIN) // after the build, the designer is the design check
  expect([state(run, 'design'), state(run, 'build'), state(run, 'check')]).toEqual(['done', 'done', 'active'])
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  run = submitted(run, sub({ kind: 'review', summary: 's', markdown: 'code', findings: [{ severity: 'major', title: 't', scenario: 's' }] }), { ...at, kind: 'review' })
  run = phaseForRole(run, 'grader', NOW + 50 * MIN)
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 70, criteria: [], fixes: [] } }), { ...at, kind: 'grade' })
  run = phaseForRole(run, 'developer', NOW + 60 * MIN) // the fix round sends the check back to pending
  expect(state(run, 'check')).toBe('pending')
  run = phaseForRole(run, 'grader', NOW + 70 * MIN) // a narrow fix: the grader grades again, nobody reviewed again
  expect([state(run, 'build'), state(run, 'check'), state(run, 'grade')]).toEqual(['done', 'done', 'active'])
  expect(reviewText(run)).toBe('Review: 0 blocker · 1 major · 0 minor · re-review pending (fix round 1)')
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g2', grade: { verdict: 'pass', score: 90, criteria: [], fixes: [] } }), { ...at, kind: 'grade', round: 1 })
  expect(reviewText(run)).toBe('Review: 0 blocker · 1 major · 0 minor · before the fix, re-graded PASS')
})

test('streams read back together, the grader never gets the build, and status and the saved status.md carry the cost', { options: { ...ZONE, notes: 'Tracker cards: scripts/cards.py <url>' } }, async ($, on) => {
  const { files, prompts } = world(on)
  const started = await crewTool($, { tool: 'mcp__crew__start_run', tool_use_id: 't1', title: 'Two streams', size: 'M', task: 'x', repo: 'r @ b' })
  expect(String(started.result)).toContain('kind "status"')
  expect(String(started.result)).not.toContain('still open')
  const dir = '/Users/test/.claude/crew/runs/20261104-1500-two-streams'
  expect(files.get(`${dir}/task.md`)).toContain('Started: 4 Nov 2026 at 15:00 (Kosova time)')

  const a = await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't2', kind: 'build', part: 'ios', summary: 'ios done', markdown: 'IOS-BUILD' })
  expect(String(a.result)).toBe(`Saved the build (ios) to ${dir}/build-ios.md.`)
  await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't3', kind: 'build', part: 'backend', summary: 'backend done', markdown: 'BACKEND-BUILD' })
  expect(files.get(`${dir}/build-ios.md`)).toContain('<!-- build (ios) by lead · 4 Nov 2026 at 15:00 (Kosova time) -->')
  const both = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't4', kind: 'build' })).result)
  expect(both).toContain('# Build · ios')
  expect(both).toContain('IOS-BUILD')
  expect(both).toContain('# Build · backend')
  expect(both).toContain('BACKEND-BUILD')

  const spawn = await $.agent.spawn({
    prompt: 'Grade it',
    description: 'Grader: two streams',
    subagentType: 'crew:grader',
    tool_use_id: 's1',
    provider: { plugin: 'engine', tier: 'core' },
    parentModel: 'claude-opus-5-5',
    background: false,
    fork: false,
  })
  // The user's standing notes ride on a crew role's brief, and on nobody else's.
  expect(prompts.at(-1)).toContain('Grade it\n\n## Standing notes from the user')
  expect(prompts.at(-1)).toContain('Tracker cards: scripts/cards.py <url>')
  await $.agent.spawn({ prompt: 'Look around', description: 'Explore', subagentType: 'Explore', tool_use_id: 's2', provider: { plugin: 'engine', tier: 'core' }, parentModel: 'claude-opus-5-5', background: false, fork: false })
  expect(prompts.at(-1)).toBe('Look around')
  const refused = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't5', kind: 'build', agentId: spawn.agentId })).result)
  expect(refused).toContain("does not read the developer's account")
  expect(refused).not.toContain('IOS-BUILD')
  // The status carries every role's summary, so it is the lead's alone.
  const noStatus = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't5b', kind: 'status', agentId: spawn.agentId })).result)
  expect(noStatus).toContain("the lead's view")
  expect(noStatus).not.toContain('Two streams')
  await $.turn.complete({ answer: 'Pass.', durationMs: 1000, isAborted: false, turnId: 'g1', reason: 'answer', agentId: spawn.agentId, usage: { ...USAGE, model: 'claude-opus-5-5' } })

  const status = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't6', kind: 'status' })).result)
  expect(status).toContain('Two streams')
  expect(status).toMatch(/Cost ≈\$0\.12 est\./)
  expect(status).toContain('Build · ios')

  // The report closes the run, so it refuses while a build has no check and no grade, and says the two ways out.
  const early = await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't7a', kind: 'report', summary: 'done', markdown: '# Report' })
  expect(String(early.result)).toContain('not ready for its report')
  expect(String(early.result)).toContain('no review and no QA result')
  expect(String(early.result)).toContain('never graded')
  expect(files.has(`${dir}/report.md`)).toBe(false)
  // One way out: the lead says on the board that the check is left out. The other: the missing role runs.
  await crewTool($, { tool: 'mcp__crew__set_phase', tool_use_id: 't7b', phase: 'check', state: 'skipped', note: 'docs only' })
  await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't7c', kind: 'grade', summary: 'pass', markdown: 'G', grade: { verdict: 'pass', score: 90, criteria: [], fixes: [] } })
  // The check record for a pull request is the lead's, and says nothing about who checked.
  const record = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't7d', kind: 'evidence' })).result)
  expect(record).not.toMatch(/crew|grader|agent|score/i)
  expect(String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 't7e', kind: 'evidence', agentId: spawn.agentId })).result)).toContain('for the lead')

  await crewTool($, { tool: 'mcp__crew__submit', tool_use_id: 't7', kind: 'report', summary: 'done', markdown: '# Report' })
  expect(files.get(`${dir}/status.md`)).toMatch(/Cost ≈\$0\.12 est\./)
  expect(files.get(`${dir}/status.md`)).toContain('took')

  // A second run while one is open says what it replaced; after a report there is nothing to say.
  const next = await crewTool($, { tool: 'mcp__crew__start_run', tool_use_id: 't8', title: 'Next', size: 'S' })
  expect(String(next.result)).not.toContain('still open')
  const again = await crewTool($, { tool: 'mcp__crew__start_run', tool_use_id: 't9', title: 'Again', size: 'S' })
  expect(String(again.result)).toContain('the run "Next" was still open')
})

test('what the first live runs showed: a first-try pass has no fix note, a run without a grader is not called ungraded, and a re-check keeps its trace', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  const major = { severity: 'major', title: 't', scenario: 's' }
  const pass = sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'pass', score: 97, criteria: [], fixes: [] } })
  // An M run that passes on the first grade: the review was not "before a fix".
  let m = startRun({ title: 'Fix', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  m = submitted(m, sub({ kind: 'review', summary: 's', markdown: 'r', findings: [] }), { ...at, kind: 'review' })
  m = submitted(m, pass, { ...at, kind: 'grade' })
  expect(reviewText(m)).toBe('Review: 0 blocker · 0 major · 0 minor')
  expect(acceptanceText(m)).toBe('PASS 97/100 · 0 of 0 passed · 0 QA-checked')

  // A reviewer and QA run has no grade phase: its criteria are QA's, and nothing reads as failed.
  let s = startRun({ title: 'Check', size: 'S', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  s = submitted(s, sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'one', verify: 'test' }, { id: 'C2', text: 'two', verify: 'test' }] }), { ...at, kind: 'brief' })
  s = submitted(s, sub({ kind: 'qa', summary: 's', markdown: 'q', results: [{ id: 'C1', status: 'pass', evidence: 'e' }, { id: 'C2', status: 'pass', evidence: 'e' }] }), { ...at, kind: 'qa' })
  expect(acceptanceText(s)).toBe('no grader in this run · 2 of 2 QA-checked')
  const drawn = plain(boardSvg({ run: s, agents: [], now: NOW }))
  expect(drawn).toContain('no grader in this run')
  expect(drawn).not.toContain('not graded yet')
  expect(drawn).not.toContain('0 of 2 passed')

  // Review, fix, review again with no grade between: the second file has its own name, and the line says what the first found.
  expect(artifactName(s, 'review')).toBe('review')
  s = submitted(s, sub({ kind: 'review', summary: 's', markdown: 'r1', findings: [major] }), { ...at, kind: 'review' })
  expect(artifactName(s, 'review')).toBe('review-2')
  expect(artifactName(s, 'review', 'design')).toBe('review-design')
  s = submitted(s, sub({ kind: 'review', summary: 's', markdown: 'r2', findings: [] }), { ...at, kind: 'review' })
  expect(reviewText(s)).toBe('Review: 0 blocker · 0 major · 0 minor · re-check (was 0 blocker, 1 major)')

  // More than four roles: the rest are one share, so the line adds up.
  const shares = [0.4, 0.2, 0.15, 0.1, 0.1, 0.05].map((share, i) => ({ role: ['lead', 'developer', 'reviewer', 'grader', 'qa', 'pm'][i]!, share }))
  expect(roleSharesText(shares)).toMatch(/ · others 15%$/)
  expect(roleSharesText(shares.slice(0, 3))).not.toContain('others')
})

test('an agent woken again by its own background command keeps its row: the time, tools and cost go on counting', () => {
  const MIN = 60_000
  const dev = { id: 'dev', type: 'crew:developer', description: 'Developer: fix it', model: 'claude-opus-5-5' }
  // First stretch: it works, starts its test run in the background and ends its turn to wait.
  let list = spawned([], { ...dev, at: NOW, round: 0 })
  for (let i = 0; i < 4; i++) list = acted(list, 'dev', 'Edit src/a.ts', NOW + i * 1000)
  list = stepped(list, 'dev', 'claude-opus-5-5', USAGE, NOW + MIN)
  list = finished(list, 'dev', { isOk: true, at: NOW + 2 * MIN, answer: 'Waiting for the test run.' })
  expect(list[0]?.status).toBe('done')
  const costSoFar = list[0]?.costUsd ?? 0
  expect(costSoFar).toBeGreaterThan(0)

  // Another agent starts in the meantime; the developer is then woken under the id it already has.
  list = spawned(list, { id: 'rev', type: 'crew:reviewer', description: 'Reviewer', model: 'claude-opus-5-5', at: NOW + 3 * MIN })
  list = spawned(list, { ...dev, at: NOW + 6 * MIN, round: 0 })
  expect(list.map(a => a.id)).toEqual(['dev', 'rev'])
  const woken = list.find(a => a.id === 'dev')
  expect(woken?.status).toBe('running')
  expect(woken?.endedAt).toBe(null)
  expect(woken?.startedAt).toBe(NOW)
  expect(woken?.tools).toBe(4)
  expect(woken?.costUsd).toBe(costSoFar)

  // Second stretch: more tool calls and steps, then the real answer.
  for (let i = 0; i < 2; i++) list = acted(list, 'dev', 'sh run-tests.sh', NOW + 6 * MIN + i * 1000)
  list = stepped(list, 'dev', 'claude-opus-5-5', USAGE, NOW + 7 * MIN)
  list = finished(list, 'dev', { isOk: true, at: NOW + 9 * MIN, answer: 'Fixed: 626 tests pass.' })
  const done = list.find(a => a.id === 'dev')
  expect(done?.status).toBe('done')
  expect(done?.tools).toBe(6)
  expect(done?.steps).toBe(2)
  expect(Math.abs((done?.costUsd ?? 0) - costSoFar * 2)).toBeLessThan(1e-9)
  expect((done?.endedAt ?? 0) - (done?.startedAt ?? 0)).toBe(9 * MIN)
  expect(done?.outcome).toBe('Fixed: 626 tests pass.')
})

test('a report waits for the checks a build is owed, and the check record reads as the author\'s own', () => {
  const at = { path: '/r/x.md', summary: '', round: 0 }
  const build = sub({ kind: 'build', summary: 's', markdown: 'b' })
  const review = sub({ kind: 'review', summary: 's', markdown: 'r', findings: [] })
  const grade = (verdict: 'pass' | 'fail') => sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict, score: verdict === 'pass' ? 92 : 60, criteria: [{ id: 'C1', pass: verdict === 'pass', evidence: 'totals_test passes' }], fixes: [] } })

  // A run that only reviews or tests has no build: it owes nothing.
  let m = startRun({ title: 'Fix', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  expect(reportDebts(m)).toEqual([])
  m = submitted(m, sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'The total is never negative', verify: 'test' }, { id: 'C2', text: 'The badge shows on the cart screen', verify: 'device' }] }), { ...at, kind: 'brief', at: NOW })
  m = submitted(m, build, { ...at, kind: 'build', at: NOW + 1000 })
  expect(reportDebts(m)).toHaveLength(2)
  m = submitted(m, review, { ...at, kind: 'review', at: NOW + 2000 })
  expect(reportDebts(m)).toEqual(['The build was never graded.'])
  m = submitted(m, grade('fail'), { ...at, kind: 'grade', at: NOW + 3000 })
  expect(reportDebts(m)).toEqual([])
  // A fix round: the code changed after the grade, so the failed grade no longer covers it.
  m = submitted(m, build, { ...at, kind: 'build', at: NOW + 4000 })
  expect(reportDebts(m)[0]).toContain('not graded again')
  m = submitted(m, grade('pass'), { ...at, kind: 'grade', at: NOW + 5000 })
  expect(reportDebts(m)).toEqual([])
  // A phase the lead marked skipped owes nothing.
  let s = startRun({ title: 'Small', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'y')
  s = submitted(s, build, { ...at, kind: 'build', at: NOW })
  s = { ...s, phases: s.phases.map(p => (p.id === 'check' || p.id === 'grade' ? { ...p, state: 'skipped' as const } : p)) }
  expect(reportDebts(s)).toEqual([])

  const record = evidenceText(m)
  expect(record).toContain('## Verification')
  expect(record).toContain('- [x] The total is never negative (test). totals_test passes')
  expect(record).toContain('- [ ] The badge shows on the cart screen (on a device). **Not checked.**')
  expect(record).not.toMatch(/crew|grader|agent|score|\/100/i)
})

const GIT_DIR = '/Users/test/.claude/crew/runs/20261104-1500-cart-total'
const startCart = ($: Engine, more: Record<string, unknown> = {}) => crewTool($, { tool: 'mcp__crew__start_run', tool_use_id: 'g1', title: 'Cart total', size: 'M', task: 'Fix the cart total', repo: 'shop @ fix/cart', base: 'origin/main', ...more })
const submitKind = ($: Engine, kind: string, more: Record<string, unknown> = {}) => crewTool($, { tool: 'mcp__crew__submit', tool_use_id: `g-${kind}`, kind, summary: 's', markdown: kind, ...more })
const gradeOf = (verdict: 'pass' | 'fail') => ({ grade: { verdict, score: verdict === 'pass' ? 92 : 60, criteria: [], fixes: verdict === 'pass' ? [] : [{ title: 'Round the total half up' }] } })

test('a build submit takes the tree id itself and writes the change file, through a temporary index that never is the checkout\'s own', { options: ZONE }, async ($, on) => {
  const { files, calls, repo, prompts } = gitWorld(on)
  const started = String((await startCart($)).result)
  // The code already differs from the base when the run starts (a review of a branch), so the change file is there at once.
  expect(started).toContain(`Checkout: /repo, diff base ${BASE.slice(0, 12)} (origin/main). Each build submit records the code's tree id and writes the change file; what already differs from that base is in ${GIT_DIR}/change.diff.`)
  expect(files.get(`${GIT_DIR}/change.diff`)).toBe(`diff ${BASE} ${tree(1)} in /repo`)

  repo.tree = tree(2)
  const built = await submitKind($, 'build', { summary: 'DEV-ACCOUNT' })
  expect(String(built.result)).toBe(`Saved the build to ${GIT_DIR}/build.md. Tree ${tree(2)}; change file ${GIT_DIR}/change.diff (base ${BASE.slice(0, 12)} → ${tree(2).slice(0, 12)}).`)
  expect(built.isError === true).toBe(false)
  expect(files.get(`${GIT_DIR}/change.diff`)).toBe(`diff ${BASE} ${tree(2)} in /repo`)
  expect(files.get(`${GIT_DIR}/build.md`)).toContain('build')

  // The recipe, call by call: the index is copied to a file in the git directory, and only that copy is written to.
  const git = calls.filter(c => c.argv[0] === 'git')
  const writes = git.filter(c => c.argv[1] === 'add' || c.argv[1] === 'write-tree')
  expect(writes.length).toBe(4)
  for (const c of writes) {
    expect(c.env.GIT_INDEX_FILE).toMatch(/^\/repo\/\.git\/tree-index-[a-z0-9]+-\d+$/)
    expect(c.cwd).toBe('/repo')
  }
  expect(git.filter(c => c.argv[1] === 'add').every(c => c.argv.join(' ') === 'git add -A')).toBe(true)
  const temps = [...new Set(writes.map(c => c.env.GIT_INDEX_FILE ?? ''))]
  expect(temps.length).toBe(2)
  for (const temp of temps) {
    expect(calls.some(c => c.argv.join(' ') === `cp /repo/.git/index ${temp}`)).toBe(true)
    expect(calls.some(c => c.argv.join(' ') === `rm -f ${temp} ${temp}.lock`)).toBe(true)
  }
  // Nothing that moves the checkout, its index or its history is ever run, and no other git call sets an index.
  expect(git.some(c => /^(checkout|reset|stash|commit|restore|clean|switch|rm|mv|apply|merge|rebase|push|fetch|pull)$/.test(c.argv[1] ?? ''))).toBe(false)
  expect(git.filter(c => !writes.includes(c)).some(c => 'GIT_INDEX_FILE' in c.env)).toBe(false)
  expect(calls.some(c => c.argv[0] === 'rm' && c.argv.includes('/repo/.git/index'))).toBe(false)

  // The tree rides on the build's artifact: the next role's facts name it.
  await spawnRole($, 'crew:reviewer', 'Review it')
  expect(prompts.at(-1)).toContain(`Latest tree: ${tree(2)} (build)`)
})

test('without a repository, or with a git that hangs, the build is still saved and the answer says what was not recorded', { options: ZONE }, async ($, on) => {
  const { files } = world(on)
  expect(String((await startCart($)).result)).toContain('Git: not a git repository (or any of the parent directories): .git. The run goes on without tree ids or change files.')
  const built = await submitKind($, 'build')
  expect(String(built.result)).toBe(`Saved the build to ${GIT_DIR}/build.md. Not recorded: the tree id and change file (not a git repository (or any of the parent directories): .git).`)
  expect(built.isError === true).toBe(false)
  expect(files.has(`${GIT_DIR}/build.md`)).toBe(true)
  expect(files.has(`${GIT_DIR}/change.diff`)).toBe(false)
  const graded = String((await submitKind($, 'grade', gradeOf('pass'))).result)
  expect(graded).toContain('Graded pass 92/100 (round 1). Its tree id could not be recorded (not a git repository')
  // With no tree id on either side the report falls back to the times: build, then grade, owes nothing.
  await crewTool($, { tool: 'mcp__crew__set_phase', tool_use_id: 'p1', phase: 'check', state: 'skipped', note: 'test' })
  expect(String((await submitKind($, 'report')).result)).toBe(`Saved the report to ${GIT_DIR}/report.md.`)
})

test('a git that does not answer costs a build nothing but its tree id, and the temporary index is still removed', { options: ZONE }, async ($, on) => {
  const { files, calls, repo } = gitWorld(on)
  await startCart($)
  repo.hangs = true
  const before = calls.length
  const built = await submitKind($, 'build')
  expect(String(built.result)).toBe(`Saved the build to ${GIT_DIR}/build.md. Not recorded: the tree id and change file (git did not start, or did not answer in 120 s).`)
  expect(built.isError === true).toBe(false)
  expect(files.has(`${GIT_DIR}/build.md`)).toBe(true)
  const after = calls.slice(before)
  const temp = after.find(c => c.argv[1] === 'add')?.env.GIT_INDEX_FILE ?? 'none'
  expect(after.some(c => c.argv.join(' ') === `rm -f ${temp} ${temp}.lock`)).toBe(true)
  expect(after.some(c => c.argv[1] === 'write-tree' || c.argv[1] === 'diff')).toBe(false)
})

test('a fix round writes the fix file from the graded tree, the report compares tree ids, and the check record says whether the code is the graded code', { options: ZONE }, async ($, on) => {
  const { files, calls, repo, prompts } = gitWorld(on)
  await startCart($)
  await submitKind($, 'brief', { goal: 'The cart total is right to the cent', constraints: ['Rounding: half up'], criteria: [{ id: 'C1', text: 'The total of 3 × 0.335 is 1.01', verify: 'test' }] })
  await submitKind($, 'build')
  await submitKind($, 'review', { findings: [] })
  const failed = String((await submitKind($, 'grade', gradeOf('fail'))).result)
  expect(failed).toBe(`Saved the grade to ${GIT_DIR}/grade.md. Graded fail 60/100 (round 1). Judged on tree ${tree(1).slice(0, 12)}.`)
  expect(files.has(`${GIT_DIR}/fix.diff`)).toBe(false)

  // The fix: the code changes, and the fix's build names both files.
  repo.tree = tree(3)
  const fixed = String((await submitKind($, 'build')).result)
  expect(fixed).toBe(
    `Saved the build to ${GIT_DIR}/build-r2.md. Tree ${tree(3)}; change file ${GIT_DIR}/change.diff (base ${BASE.slice(0, 12)} → ${tree(3).slice(0, 12)}); fix file ${GIT_DIR}/fix.diff (graded ${tree(1).slice(0, 12)} → ${tree(3).slice(0, 12)}).`,
  )
  expect(files.get(`${GIT_DIR}/fix.diff`)).toBe(`diff ${tree(1)} ${tree(3)} in /repo`)
  expect(files.get(`${GIT_DIR}/change.diff`)).toBe(`diff ${BASE} ${tree(3)} in /repo`)

  // A role of the fix round gets the fix file and the grader's fixes with its facts.
  await spawnRole($, 'crew:reviewer', 'Review the fix')
  expect(prompts.at(-1)).toContain('Run: Cart total · fix round 1')
  expect(prompts.at(-1)).toContain(`Fix file: ${GIT_DIR}/fix.diff (graded tree ${tree(1).slice(0, 12)} → tree ${tree(3).slice(0, 12)})`)
  expect(prompts.at(-1)).toContain("Grader's fixes, round 1:\n- Round the total half up")

  // The report: the latest build's tree is not the graded tree, whatever the clock says.
  const early = String((await submitKind($, 'report')).result)
  expect(early).toContain(`The code changed after the last grade (graded tree ${tree(1).slice(0, 12)}, latest build ${tree(3).slice(0, 12)}), and that code was not graded again.`)
  await submitKind($, 'grade', gradeOf('pass'))

  // The check record's first line: the same code, then code that changed after the grade. Only the lead gets it.
  const same = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 'e1', kind: 'evidence' })).result)
  expect(same.split('\n')[0]).toBe(`Code: the code as it is now (tree ${tree(3).slice(0, 12)}) is the code that was graded.`)
  expect(same.split('\n').slice(1, 3)).toEqual(['', '## Verification'])
  repo.tree = tree(4)
  const changed = String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 'e2', kind: 'evidence' })).result)
  expect(changed.split('\n')[0]).toBe(`Code: changed since the grade (graded tree ${tree(3).slice(0, 12)}, now ${tree(4).slice(0, 12)}). Grade the change before it ships.`)
  for (const record of [same, changed]) expect(record).not.toMatch(/crew|grader|agent|score|\/repo|\/Users/i)
  const gitCalls = calls.length
  expect(String((await crewTool($, { tool: 'mcp__crew__read', tool_use_id: 'e3', kind: 'evidence', agentId: 'id-crew:reviewer' })).result)).toContain('for the lead')
  expect(calls.length).toBe(gitCalls)
  // The graded code is the built code: the report closes the run.
  expect(String((await submitKind($, 'report')).result)).toBe(`Saved the report to ${GIT_DIR}/report.md.`)
})

test('a stream\'s build does no git, and start_run measures from the code as it is unless a base is given', { options: ZONE }, async ($, on) => {
  const { calls, repo, files } = gitWorld(on)
  // No base given: the run builds, so the change is measured from the code as the run found it, and nothing the
  // branch already had is in the change file. No change file exists until a build is submitted.
  const started = String((await startCart($, { checkout: '/elsewhere/wt', base: undefined })).result)
  expect(started).toContain(`Checkout: /repo, diff base ${tree(1).slice(0, 12)} (the code when the run started). Each build submit records the code's tree id and writes the change file.`)
  expect(started).not.toContain('already differs')
  expect(files.has(`${GIT_DIR}/change.diff`)).toBe(false)
  expect(calls.find(c => c.argv.join(' ') === 'git rev-parse --show-toplevel')?.cwd).toBe('/elsewhere/wt')
  expect(calls.some(c => c.argv[1] === 'merge-base')).toBe(false)
  repo.tree = tree(2)
  expect(String((await submitKind($, 'build')).result)).toBe(`Saved the build to ${GIT_DIR}/build.md. Tree ${tree(2)}; change file ${GIT_DIR}/change.diff (base ${tree(1).slice(0, 12)} → ${tree(2).slice(0, 12)}).`)
  expect(files.get(`${GIT_DIR}/change.diff`)).toBe(`diff ${tree(1)} ${tree(2)} in /repo`)
  // The saved build names the code it is about.
  expect(files.get(`${GIT_DIR}/build.md`)).toMatch(new RegExp(`^<!-- build by lead · .* · tree ${tree(2)} -->`))
  repo.tree = tree(1)
  const before = calls.length
  const part = await submitKind($, 'build', { part: 'ios' })
  expect(String(part.result)).toBe(`Saved the build (ios) to ${GIT_DIR}/build-ios.md.`)
  expect(calls.length).toBe(before)
  for (const kind of ['review', 'plan']) await submitKind($, kind, { findings: [] })
  expect(calls.length).toBe(before)

  // A given base is resolved to a commit before anything uses it; text that names none starts the run without one.
  const given = String((await startCart($, { base: 'release' })).result)
  expect(given).toContain(`diff base ${OTHER_BASE.slice(0, 12)} (release)`)
  expect(calls.some(c => c.argv.join(' ') === 'git rev-parse --verify --quiet --end-of-options release^{commit}')).toBe(true)
  const bad = String((await startCart($, { base: '--output=/tmp/x' })).result)
  expect(bad).toContain('Run 20261104-1500-cart-total started')
  expect(bad).toContain('Checkout: /repo. Git: the diff base given to start_run names no commit. Builds record a tree id but no change file')
  expect(calls.some(c => c.argv[1] === 'diff' && c.argv.some(a => a.includes('/tmp/x')))).toBe(false)
  expect(String((await submitKind($, 'build')).result)).toBe(`Saved the build to ${GIT_DIR}/build.md. Tree ${tree(1)}. Not recorded: the change file (the diff base given to start_run names no commit).`)
})

test('a crew role spawned in an open run gets the run facts once; the grader never the developer\'s account; a resumed or other agent nothing', { options: { ...ZONE, notes: 'Tracker cards: scripts/cards.py <url>' } }, async ($, on) => {
  const { files, prompts } = gitWorld(on)
  // No run open: a crew role gets its notes and no facts.
  await spawnRole($, 'crew:reviewer', 'Review it')
  expect(prompts.at(-1)).toContain('## Standing notes from the user')
  expect(prompts.at(-1)).not.toContain('## Run facts')

  await startCart($)
  await submitKind($, 'brief', {
    goal: 'The cart total is right to the cent',
    constraints: ['Version: 2.4.1', 'Copy:  "Total  due"'],
    criteria: [{ id: 'C1', text: 'The total of 3 × 0.335 is 1.01', verify: 'test' }, { id: 'C2', text: 'The badge shows on the cart screen', verify: 'device' }],
  })
  expect(JSON.parse(files.get(`${GIT_DIR}/brief.json`) ?? '{}')).toEqual({
    criteria: [{ id: 'C1', text: 'The total of 3 × 0.335 is 1.01', verify: 'test' }, { id: 'C2', text: 'The badge shows on the cart screen', verify: 'device' }],
    goal: 'The cart total is right to the cent',
    constraints: ['Version: 2.4.1', 'Copy:  "Total  due"'],
  })
  await submitKind($, 'build', { summary: 'DEV-ACCOUNT-SUMMARY', markdown: 'DEV-ACCOUNT-BODY' })

  await spawnRole($, 'crew:reviewer', 'Review it')
  const facts = prompts.at(-1) ?? ''
  expect(facts.startsWith('Review it\n\n## Standing notes from the user (they hold for every crew run)\n\nTracker cards: scripts/cards.py <url>\n\n## Run facts (from the crew tool)\n\nCurrent as of 4 Nov 2026 at 15:00 (Kosova time).')).toBe(true)
  expect(facts.match(/## Run facts/g)?.length).toBe(1)
  for (const line of [
    'Run: Cart total · first try',
    'Goal: The cart total is right to the cent',
    `Checkout: /repo · diff base ${BASE.slice(0, 12)} (origin/main)`,
    `Change file: ${GIT_DIR}/change.diff (base ${BASE.slice(0, 12)} → tree ${tree(1).slice(0, 12)})`,
    `Latest tree: ${tree(1)} (build)`,
    'Read with mcp__crew__read when you need more: brief, build',
    'Criteria (id [how checked] text):\n- C1 [test] The total of 3 × 0.335 is 1.01\n- C2 [device] The badge shows on the cart screen',
    'Constraints (word for word):\n- Version: 2.4.1\n- Copy:  "Total  due"',
  ]) {
    expect(facts).toContain(line)
  }
  expect(facts).not.toContain('Fix file')
  expect(facts).not.toContain("Grader's fixes")
  expect(facts.length).toBeLessThan('Review it'.length + 200 + FACTS_MAX)

  // The grader: the same facts, the build's tree, and nothing of what the developer wrote about its work.
  await spawnRole($, 'crew:grader', 'Grade it')
  const graders = prompts.at(-1) ?? ''
  expect(graders).toContain(`Latest tree: ${tree(1)} (build)`)
  expect(graders).toContain('Read with mcp__crew__read when you need more: brief\n')
  expect(graders).not.toMatch(/DEV-ACCOUNT/)
  expect(facts).not.toMatch(/DEV-ACCOUNT/)

  // A resumed crew agent and an agent that is no crew role keep the prompt they were given, byte for byte.
  await spawnRole($, 'crew:reviewer', 'Carry on', { resume: { agentId: 'id-crew:reviewer' } })
  expect(prompts.at(-1)).toBe('Carry on')
  await spawnRole($, 'Explore', 'Look around')
  expect(prompts.at(-1)).toBe('Look around')

  // A closed run: no facts either.
  await crewTool($, { tool: 'mcp__crew__set_phase', tool_use_id: 'p1', phase: 'check', state: 'skipped', note: 'test' })
  await submitKind($, 'grade', gradeOf('pass'))
  await submitKind($, 'report')
  await spawnRole($, 'crew:qa', 'Check it')
  expect(prompts.at(-1)).not.toContain('## Run facts')
})

test('the report owes a grade by tree id, and by the times when either id is missing', () => {
  const at = { path: '/r/x.md', summary: '', round: 0 }
  const build = sub({ kind: 'build', summary: 's', markdown: 'b' })
  const grade = sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'pass', score: 90, criteria: [], fixes: [] } })
  let m = startRun({ title: 'Fix', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x')
  m = { ...m, phases: m.phases.map(p => (p.id === 'check' ? { ...p, state: 'skipped' as const } : p)) }
  m = submitted(m, build, { ...at, kind: 'build', at: NOW, tree: tree(1) })
  m = submitted(m, grade, { ...at, kind: 'grade', at: NOW + 1000, tree: tree(1) })
  expect([latestTree(m), gradedTree(m)]).toEqual([{ tree: tree(1), from: 'grade' }, tree(1)])
  expect(reportDebts(m)).toEqual([])
  // A later build of the very same code (a build submitted again, or the merged streams) owes nothing: the id decides, not the clock.
  const same = submitted(m, build, { ...at, kind: 'build', at: NOW + 2000, tree: tree(1) })
  expect(reportDebts(same)).toEqual([])
  // Other code after the grade is owed a grade.
  const other = submitted(m, build, { ...at, kind: 'build', at: NOW + 2000, tree: tree(2) })
  expect(reportDebts(other)).toEqual([`The code changed after the last grade (graded tree ${tree(1).slice(0, 12)}, latest build ${tree(2).slice(0, 12)}), and that code was not graded again.`])
  // Code that changed between the build and the grade (the graded tree is not the built one) is owed one too, though the grade is the later of the two:
  // the text says which way round it was, and that a build for the code as it is clears it.
  const drift = submitted(submitted(startRun({ title: 'Fix', size: 'M', task: 'x', repo: 'r @ b', phases: [] }, NOW, '/r', 'x'), build, { ...at, kind: 'build', at: NOW, tree: tree(1) }), grade, { ...at, kind: 'grade', at: NOW + 1000, tree: tree(5) })
  expect(reportDebts({ ...drift, phases: drift.phases.map(p => (p.id === 'check' ? { ...p, state: 'skipped' as const } : p)) })).toEqual([
    `The code was graded on tree ${tree(5).slice(0, 12)}, but the latest build is tree ${tree(1).slice(0, 12)}: the code changed between the two. Submit a build for the code as it is, or grade again.`,
  ])
  // An id missing on either side (a run saved before 1.0.0, a submit where git failed): the 0.4.0 rule, by the times.
  const noBuildId = submitted(m, build, { ...at, kind: 'build', at: NOW + 2000 })
  expect(reportDebts(noBuildId)).toEqual(['A build was submitted after the last grade, and that code was not graded again.'])
  const noGradeId = submitted(submitted(m, build, { ...at, kind: 'build', at: NOW + 2000, tree: tree(2) }), grade, { ...at, kind: 'grade', at: NOW + 3000 })
  expect(gradedTree(noGradeId)).toBe(undefined)
  expect(reportDebts(noGradeId)).toEqual([])
  const old: Run = { ...m, artifacts: m.artifacts.map(({ tree: _tree, ...a }) => a) }
  expect(reportDebts(old)).toEqual([])
  expect(latestTree(old)).toBe(null)
  // The run's start tree is the latest only until a build: a build that recorded none leaves the latest tree unknown.
  const started = { checkout: '/repo', base: BASE, baseFrom: 'main', startTree: tree(7) }
  expect(latestTree({ ...old, git: started })).toBe(null)
  expect(latestTree({ ...old, artifacts: [], git: started })).toEqual({ tree: tree(7), from: 'start' })
})

test('the check record\'s first line: the graded code, changed code, or why it cannot be told; never a path or a word about who checked', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  let run = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: [{ id: 'C1', text: 'One', verify: 'test' }] }), { ...at, kind: 'brief' })
  const first = (now?: { tree?: string; why?: string }) => evidenceText(run, now).split('\n')[0]
  // No grade yet, then a grade that recorded no tree (a run saved before 1.0.0).
  expect(first({ tree: tree(1) })).toBe('Code: cannot tell whether this is the graded code (no grade recorded a tree).')
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'pass', score: 90, criteria: [{ id: 'C1', pass: true, evidence: 'ok' }], fixes: [] } }), { ...at, kind: 'grade' })
  expect(first({ tree: tree(1) })).toBe('Code: cannot tell whether this is the graded code (no grade recorded a tree).')
  expect(first({})).toBe('Code: cannot tell whether this is the graded code (this run recorded no checkout).')
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'pass', score: 90, criteria: [{ id: 'C1', pass: true, evidence: 'ok' }], fixes: [] } }), { ...at, kind: 'grade', tree: tree(1) })
  expect(first({ tree: tree(1) })).toBe(`Code: the code as it is now (tree ${tree(1).slice(0, 12)}) is the code that was graded.`)
  expect(first({ tree: tree(2) })).toBe(`Code: changed since the grade (graded tree ${tree(1).slice(0, 12)}, now ${tree(2).slice(0, 12)}). Grade the change before it ships.`)
  expect(first({ why: 'git: not a git repository' })).toBe('Code: cannot tell whether this is the graded code (git: not a git repository).')
  for (const now of [{ tree: tree(1) }, { tree: tree(2) }, { why: 'git: not a git repository' }, {}]) {
    const record = evidenceText(run, now)
    expect(record.split('\n').slice(1, 3)).toEqual(['', '## Verification'])
    expect(record).not.toMatch(/crew|grader|agent|score|\/100|\/r\//i)
  }
  // Without the code's state the record is the section alone, as before; a run with no criteria still gets its line.
  expect(evidenceText(run).startsWith('## Verification')).toBe(true)
  expect(evidenceText(feature(), { tree: tree(1) })).toBe('Code: cannot tell whether this is the graded code (no grade recorded a tree).\n\nThis run has no acceptance criteria, so there is no check record.')
})

test('the run facts stay inside their bound: long criteria are clipped, none is dropped, and a run without git or a brief still reads true', () => {
  const at = { path: '/r/x.md', summary: 'DEV-SUMMARY', round: 0, at: NOW }
  const many = Array.from({ length: 40 }, (_, i) => ({ id: `C${i + 1}`, text: `Criterion ${i + 1}: ${'x'.repeat(500)}`.slice(0, 500), verify: i % 2 === 0 ? 'review' : 'device' }))
  const constraints = Array.from({ length: 25 }, (_, i) => `Constraint ${i + 1}: ${'v'.repeat(380)}`)
  const brief = sub({ kind: 'brief', summary: 's', markdown: 'b', goal: `  The goal ${'g'.repeat(600)}`, constraints: [...constraints, '', 7], criteria: many })
  expect([brief.goal.length, brief.constraints.length, brief.constraints[0]?.length]).toEqual([400, 20, 394])
  expect(structuredOf(brief)).toEqual({ criteria: many, goal: brief.goal, constraints: brief.constraints })
  // A brief without them saves neither, and a kind that is no brief never carries them.
  expect(structuredOf(sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: many.slice(0, 1) }))).toEqual({ criteria: many.slice(0, 1) })
  expect(sub({ kind: 'plan', summary: 's', markdown: 'p', goal: 'g', constraints: ['c'] }).constraints).toEqual([])

  const git = { checkout: '/Users/test/code/shop-app', base: BASE, baseFrom: 'origin/main', startTree: tree(1), change: { path: '/Users/test/.claude/crew/runs/x/change.diff', from: BASE, to: tree(2) }, fix: { path: '/Users/test/.claude/crew/runs/x/fix.diff', from: tree(1), to: tree(2) } }
  let run: Run = { ...feature(), title: `A long title ${'t'.repeat(300)}`, git }
  run = submitted(run, brief, { ...at, kind: 'brief' })
  expect([run.goal, run.constraints?.length]).toEqual([brief.goal, 20])
  run = submitted(run, sub({ kind: 'build', summary: 'DEV-SUMMARY', markdown: 'DEV-BODY' }), { ...at, kind: 'build', tree: tree(2) })
  run = submitted(run, sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 50, criteria: [], fixes: Array.from({ length: 14 }, (_, i) => ({ title: `Fix ${i + 1}: ${'f'.repeat(400)}` })) } }), { ...at, kind: 'grade', tree: tree(2) })
  for (const role of ['developer', 'reviewer', 'qa', 'grader']) {
    const text = factsText(run, role, NOW)
    expect(text.length).toBeLessThanOrEqual(FACTS_MAX)
    for (const c of many) expect(text).toContain(`\n- ${c.id} [${c.verify}] Criterion ${c.id.slice(1)}: `)
    expect(text.match(/^- Constraint \d+: /gm)?.length).toBe(20)
    expect(text).toContain('(Lines ending in … are cut here: read the brief for them in full.)')
    expect(text).toContain("Grader's fixes, round 1:\n- Fix 1: ")
    expect(text).toContain('- (+4 more: read the grade)')
    expect(text).toContain('fix round 1')
    expect(text).toContain(`Fix file: /Users/test/.claude/crew/runs/x/fix.diff (graded tree ${tree(1).slice(0, 12)} → tree ${tree(2).slice(0, 12)})`)
    expect(text).not.toMatch(/DEV-/)
    expect(text.includes('more: brief, build, grade')).toBe(role !== 'grader')
  }
  expect(factsText(run, 'grader', NOW)).toContain('more: brief, grade\n')
  // A change file older than the latest tree says so.
  const moved = submitted({ ...run, verdict: null }, sub({ kind: 'build', summary: 's', markdown: 'b' }), { ...at, kind: 'build', round: 1, tree: tree(3) })
  expect(factsText(moved, 'reviewer', NOW)).toContain(`→ tree ${tree(2).slice(0, 12)} · older than the latest tree)`)

  // A run saved before 1.0.0 (no git, no goal), and one where git failed: no git lines, the request for a goal, the reason once.
  const old = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: many.slice(0, 2) }), { ...at, kind: 'brief' })
  const plain = factsText(old, 'qa', NOW)
  expect(plain).toContain('Goal: the request: Add dark mode')
  expect(plain).not.toMatch(/Checkout|Change file|Latest tree|Git:|Constraints|fixes/)
  expect(factsText({ ...old, git: { checkout: '', base: '', baseFrom: '', problem: 'not a git repository' } }, 'qa', NOW)).toContain('Git: not a git repository. No tree id or change file was recorded')
  expect(factsText(feature(), 'pm', NOW)).toContain('Criteria: none in this run yet (no brief was submitted).')
  // Far past any real brief the texts reach their floor and the block grows by a line per criterion, ids intact.
  const huge = submitted(feature(), sub({ kind: 'brief', summary: 's', markdown: 'b', criteria: Array.from({ length: 150 }, (_, i) => ({ id: `C${i + 1}`, text: 'y'.repeat(300), verify: 'test' })) }), { ...at, kind: 'brief' })
  const wide = factsText(huge, 'qa', NOW)
  expect(wide.match(/^- C\d+ \[test\] y{23}…$/gm)?.length).toBe(150)
  expect(wide.length).toBeLessThan(FACTS_MAX + 150 * 45)
})

test('a build whose tree was not recorded leaves no older tree or change file in the facts, and a git problem is told only while it holds', { options: ZONE }, async ($, on) => {
  const { files, repo, prompts, clock } = gitWorld(on)
  // git hangs while the run starts: the base is known, the start tree is not.
  repo.hangs = true
  expect(String((await startCart($)).result)).toContain(`Checkout: /repo, diff base ${BASE.slice(0, 12)} (origin/main). Each build submit records the code's tree id and writes the change file. Git: git did not start, or did not answer in 120 s.`)
  const facts = async (role: string): Promise<string> => {
    await spawnRole($, role, 'Go')
    return (prompts.at(-1) ?? '').split('## Run facts (from the crew tool)')[1] ?? ''
  }
  expect(await facts('crew:developer')).toContain('Git: git did not start, or did not answer in 120 s. No tree id or change file was recorded: use the diff command your brief gives.')

  // A brief whose Constraints are only in its markdown: the answer says the roles will not get them. With the field, it is silent.
  const criteria = [{ id: 'C1', text: 'The total is right', verify: 'test' }]
  const unsent = String((await submitKind($, 'brief', { markdown: '# Brief\n\n## Constraints\n- Rounding: half up', criteria })).result)
  expect(unsent).toBe(`Saved the brief to ${GIT_DIR}/brief.md. Its markdown has a Constraints section, but no \`constraints\` were passed: the roles will not get them with their facts. Submit the brief again with \`constraints\`, one string each.`)
  expect(String((await submitKind($, 'brief', { markdown: '# Brief\n\n## Constraints\n- Rounding: half up', criteria, constraints: ['Rounding: half up'] })).result)).toBe(`Saved the brief to ${GIT_DIR}/brief.md.`)

  // git answers again: the build records its tree and the change file, and the start's problem is no longer told.
  repo.hangs = false
  await submitKind($, 'build')
  const first = await facts('crew:reviewer')
  expect(first).toContain(`Change file: ${GIT_DIR}/change.diff (base ${BASE.slice(0, 12)} → tree ${tree(1).slice(0, 12)})`)
  expect(first).toContain(`Latest tree: ${tree(1)} (build)`)
  expect(first).not.toContain('Git:')
  await submitKind($, 'review', { findings: [] })
  await submitKind($, 'grade', gradeOf('fail'))

  // The fix's build fails in git (warnings first, then the failure): its answer gives git's reason, not the warning.
  repo.tree = tree(3)
  repo.addFails = true
  await clock.advance(60_000)
  expect(String((await submitKind($, 'build')).result)).toBe(`Saved the build to ${GIT_DIR}/build-r2.md. Not recorded: the tree id and change file (adding files failed).`)
  // Whoever checks the fix is not told that the graded tree and its change file are the code as it is.
  for (const role of ['crew:reviewer', 'crew:grader']) {
    const stale = await facts(role)
    expect(stale).toContain('fix round 1')
    expect(stale).toContain('Latest tree: not recorded for the latest build, so no change file is named here: use the diff command your brief gives.')
    expect(stale).not.toMatch(/Change file|Fix file/)
    expect(stale).not.toContain(tree(1))
  }
  // The report still compares the times when the latest build has no id.
  expect(String((await submitKind($, 'report')).result)).toContain('A build was submitted after the last grade, and that code was not graded again.')

  // The next build that git answers for brings the tree, the change file and the fix file back.
  repo.addFails = false
  await submitKind($, 'build')
  const again = await facts('crew:reviewer')
  expect(again).toContain(`Change file: ${GIT_DIR}/change.diff (base ${BASE.slice(0, 12)} → tree ${tree(3).slice(0, 12)})`)
  expect(again).toContain(`Fix file: ${GIT_DIR}/fix.diff (graded tree ${tree(1).slice(0, 12)} → tree ${tree(3).slice(0, 12)})`)
  expect(again).toContain(`Latest tree: ${tree(3)} (build)`)
  expect(files.get(`${GIT_DIR}/fix.diff`)).toBe(`diff ${tree(1)} ${tree(3)} in /repo`)
})

test('the latest tree is unknown after a build without one, a stream\'s build included, and the facts then name no change file', () => {
  const at = { path: '/r/x.md', summary: '', round: 0, at: NOW }
  const build = sub({ kind: 'build', summary: 's', markdown: 'b' })
  const grade = sub({ kind: 'grade', summary: 's', markdown: 'g', grade: { verdict: 'fail', score: 50, criteria: [], fixes: [{ title: 'Fix it' }] } })
  const git = { checkout: '/repo', base: BASE, baseFrom: 'main', startTree: tree(1), change: { path: '/runs/x/change.diff', from: BASE, to: tree(1) }, fix: { path: '/runs/x/fix.diff', from: tree(1), to: tree(2) } }
  const start: Run = { ...feature(), git }
  expect([isTreeUnknown(start), latestTree(start)]).toEqual([false, { tree: tree(1), from: 'start' }])

  // Streams: their builds record no tree, so the tree and the change file of the run's start are not the merged code.
  const streams = submitted(start, sub({ kind: 'build', summary: 's', markdown: 'b', part: 'ios' }), { ...at, kind: 'build', part: 'ios' })
  expect([isTreeUnknown(streams), latestTree(streams)]).toEqual([true, null])
  const merged = factsText(streams, 'reviewer', NOW)
  expect(merged).toContain('Latest tree: not recorded for the latest build, so no change file is named here: use the diff command your brief gives.')
  expect(merged).not.toMatch(/Change file|Fix file|Git:/)
  expect(merged).not.toContain(tree(1))

  // A build with a tree, a grade, then a build without one: unknown, until something records a tree again.
  let run = submitted(start, build, { ...at, kind: 'build', tree: tree(2) })
  run = submitted(run, grade, { ...at, kind: 'grade', tree: tree(2) })
  expect(latestTree(run)).toEqual({ tree: tree(2), from: 'grade' })
  run = submitted(run, build, { ...at, kind: 'build', round: 1 })
  expect([isTreeUnknown(run), latestTree(run), gradedTree(run)]).toEqual([true, null, tree(2)])
  expect(factsText(run, 'grader', NOW)).not.toMatch(/Change file|Fix file/)
  // A review after it records nothing and changes nothing; a grade records the tree it judged, and the older change file says it is older.
  run = submitted(run, sub({ kind: 'review', summary: 's', markdown: 'r', findings: [] }), { ...at, kind: 'review', round: 1 })
  expect(isTreeUnknown(run)).toBe(true)
  run = submitted(run, grade, { ...at, kind: 'grade', round: 1, tree: tree(3) })
  expect([isTreeUnknown(run), latestTree(run)]).toEqual([false, { tree: tree(3), from: 'grade' }])
  expect(factsText(run, 'developer', NOW)).toContain(`Change file: /runs/x/change.diff (base ${BASE.slice(0, 12)} → tree ${tree(1).slice(0, 12)} · older than the latest tree)`)

  // A git problem from the run's start is told by what is missing now: only the change file, everything, then nothing.
  const noBase: Run = { ...feature(), git: { checkout: '/repo', base: '', baseFrom: '', startTree: tree(1), problem: 'no diff base: HEAD has no merge base with origin/main or main' } }
  expect(factsText(noBase, 'qa', NOW)).toContain('Git: no diff base: HEAD has no merge base with origin/main or main. No change file was recorded: use the diff command your brief gives.')
  expect(factsText(noBase, 'qa', NOW)).not.toContain('No tree id')
  const noStart: Run = { ...feature(), git: { checkout: '/repo', base: BASE, baseFrom: 'main', problem: 'git did not start, or did not answer in 120 s' } }
  expect(factsText(noStart, 'qa', NOW)).toContain('No tree id or change file was recorded')
  const healed = submitted({ ...noStart, git: { checkout: '/repo', base: BASE, baseFrom: 'main', problem: 'git did not start, or did not answer in 120 s', change: git.change } }, build, { ...at, kind: 'build', tree: tree(1) })
  expect(factsText(healed, 'qa', NOW)).not.toContain('Git:')

  // A Constraints section in a brief's markdown: a heading, a numbered heading, a bold label or a plain label; not a word in a sentence.
  for (const text of ['## Constraints\n- a', '# Brief\n\n### 3. Constraints', '**Constraints**\n- a', '- **Constraints:** a', 'Constraints: a, b']) expect(hasConstraintsSection(text)).toBe(true)
  for (const text of ['# Brief', 'Constraints of the API are loose.', 'There are no constraints.', '## Unconstrained']) expect(hasConstraintsSection(text)).toBe(false)
})
