// crew: the git work the run's facts rest on. I/O only and no state: every function runs git through the engine
// (an argument vector, never a shell) and answers with a value or with why it has none. Nothing here throws, and
// nothing changes the checkout: a tree id is taken through a temporary index kept in the git directory, so the
// checkout's own index, its staged changes and its files stay as they are. Each is a function declaration: the
// engine follows `$` across an import only into one.

import type { EngineInterface } from 'claude-code'

type Runner = Pick<EngineInterface, 'process'>

export type Got = { ok: true; value: string } | { ok: false; why: string }

const TREE = /^[0-9a-f]{40,64}$/

/** Counts the temporary indexes of this process, so two submits at the same moment never share one. */
let taken = 0

/** One line of git's own words, without paths: the reason is shown to roles and may reach a pull request's text. */
function reasonOf(stderr: string, fallback: string): string {
  const lines = stderr
    .split('\n')
    .map(l => l.trim())
    .filter(l => l !== '')
  // git prints warnings before the failure: the reason is its last fatal or error line, else its first line.
  const line = lines.findLast(l => /^(?:fatal|error):/i.test(l)) ?? lines[0] ?? fallback
  const plain = line
    .replace(/^(?:fatal|error):\s*/i, '')
    .replace(/(^|[\s'"(=:])(?:~|\.{1,2})?\/[^\s'")]*/g, '$1<path>')
    .replace(/\s+/g, ' ')
    .trim()
  return plain.length > 160 ? `${plain.slice(0, 159)}…` : plain
}

async function git($: Runner, cwd: string | undefined, args: readonly string[], timeoutMs: number, env: Record<string, string> = {}): Promise<Got> {
  try {
    const done = await $.process.run(['git', ...args], { ...(cwd === undefined || cwd === '' ? {} : { cwd }), env: { GIT_OPTIONAL_LOCKS: '0', ...env }, timeoutMs })
    if (done.exitCode === 0) return { ok: true, value: done.stdout.trim() }
    return { ok: false, why: reasonOf(done.stderr, `git ${args[0] ?? ''} failed with exit code ${done.exitCode}`) }
  } catch {
    // The engine rejects when the command cannot start (no git, no such folder) or is still running at the timeout.
    // Its words are not relied on to tell the two apart, and may carry a path: the reason names both.
    return { ok: false, why: `git did not start, or did not answer in ${Math.round(timeoutMs / 1000)} s` }
  }
}

/** The top folder of the checkout at `given` (absent: the session's folder). */
export function checkoutOf($: Runner, given?: string): Promise<Got> {
  return git($, given, ['rev-parse', '--show-toplevel'], 15_000)
}

/**
 * The commit the change is measured from, and where it came from. A given ref is resolved to its commit id first, so
 * what reaches `git diff` later is always an id, never text that could be read as an option. Without one: the merge
 * base with origin/main, then with main.
 */
export async function baseOf($: Runner, checkout: string, given?: string): Promise<{ ok: true; sha: string; from: string } | { ok: false; why: string }> {
  if (given !== undefined && given !== '') {
    const got = await git($, checkout, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${given}^{commit}`], 15_000)
    if (got.ok && TREE.test(got.value)) return { ok: true, sha: got.value, from: given.length > 60 ? `${given.slice(0, 59)}…` : given }
    // A ref git does not know exits quietly; only a git that did not run or answer adds its own reason.
    return { ok: false, why: `the diff base given to start_run names no commit${got.ok || got.why.includes('exit code') ? '' : ` (${got.why})`}` }
  }
  for (const ref of ['origin/main', 'main']) {
    const got = await git($, checkout, ['merge-base', 'HEAD', ref], 15_000)
    if (got.ok && TREE.test(got.value)) return { ok: true, sha: got.value, from: ref }
  }
  return { ok: false, why: 'no diff base: HEAD has no merge base with origin/main or main' }
}

/**
 * The tree id of the code as it is now, committed or not, new files included. It copies the checkout's index to a
 * temporary file in the git directory, adds everything to that copy and writes its tree. A temporary index inside
 * the work tree would be added to the tree itself, so the git directory is the one safe place for it.
 */
export async function treeOf($: Runner, checkout: string): Promise<Got> {
  taken += 1
  const name = `tree-index-${Date.now().toString(36)}-${taken}`
  const paths = await git($, checkout, ['rev-parse', '--git-path', 'index', '--git-path', name], 15_000)
  if (!paths.ok) return paths
  const absolute = (path: string): string => (path.startsWith('/') ? path : `${checkout.replace(/\/+$/, '')}/${path}`)
  const [index, temp] = paths.value.split('\n').map(line => absolute(line.trim()))
  if (index === undefined || temp === undefined || !temp.endsWith(`/${name}`)) return { ok: false, why: 'git did not name its index file' }
  const env = { GIT_INDEX_FILE: temp }
  try {
    // A repo with no index yet has nothing to copy: git then builds the temporary one from nothing.
    await $.process.run(['cp', index, temp], { timeoutMs: 15_000 }).catch(() => undefined)
    const added = await git($, checkout, ['add', '-A'], 120_000, env)
    if (!added.ok) return added
    const tree = await git($, checkout, ['write-tree'], 15_000, env)
    if (!tree.ok) return tree
    return TREE.test(tree.value) ? tree : { ok: false, why: 'git wrote no tree id' }
  } finally {
    await $.process.run(['rm', '-f', temp, `${temp}.lock`], { timeoutMs: 15_000 }).catch(() => undefined)
  }
}

/** The tree a commit holds: tells whether the code at the start of a run already differs from its base. */
export function treeOfCommit($: Runner, checkout: string, sha: string): Promise<Got> {
  return git($, checkout, ['rev-parse', '--verify', '--quiet', `${sha}^{tree}`], 15_000)
}

/**
 * Writes the diff between two ids (commits or trees) to a file, new files included. Git writes the file itself, so
 * the size of the diff has no limit here. Only full ids are taken: nothing else may reach git's arguments.
 */
export async function diffTo($: Runner, checkout: string, from: string, to: string, outPath: string): Promise<Got> {
  if (!TREE.test(from) || !TREE.test(to)) return { ok: false, why: 'the diff needs two full ids' }
  return git($, checkout, ['diff', '--no-ext-diff', '--no-color', `--output=${outPath}`, from, to], 60_000)
}
