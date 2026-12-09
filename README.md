# crew

A product crew for a coding task. You stay the decision maker; a lead (your Claude Code session) runs role agents that brief, design, plan, build, review, test and grade the change, and a board beside the chat shows who is doing what, for how long and at what cost.

## Install

crew is a mod: it adds tools, a board and hooks, so it needs a Claude Code version with mods. It is built and tested on 2.1.335.

- **From this repo**, in Claude Code 2.1.275 or later:

```
/plugin install crew --marketplace yllfejziu/claude-crew
```

  On an older version, add the marketplace first: `/plugin marketplace add yllfejziu/claude-crew`, then `/plugin install crew@claude-crew`.
- **From a clone**, to try it or to change it:

```
git clone https://github.com/yllfejziu/claude-crew.git
claude --plugin-dir claude-crew
```

Then type `/crew:run` and a task. If the command or the board is missing in a session that was already open, run `/reload-plugins` or start a new session.

## Use

```
/crew:run add dark mode to settings
/crew:run reviewer: the cart total fix on this branch
/crew:run reviewer,qa: PR 512
/crew:run fix the cart total rounding on card 512 and ship it
```

Name the roles before a colon and you get exactly those; otherwise the lead picks the smallest line-up that fits and says which.

| Size | When | Line-up (→ then, ∥ at the same time) |
|---|---|---|
| S | one role's job: a review, a QA pass, a small clear change | the role asked for, or developer → reviewer |
| M | a bug fix or small feature | lead's brief → developer → reviewer ∥ QA → grader |
| L | a feature, a new screen, product or design choices | PM → your approval → designer ∥ architect → developer → reviewer ∥ QA → grader |

## The roles

| Role | Delivers | Model |
|---|---|---|
| PM | the brief: goal, scope, 3 to 8 acceptance criteria and how each is checked | opus |
| Designer | flow, screens, states and copy in the app's design language; after the build, a check of the built screens against it | opus |
| Architect | the plan: files, approach, tests, risks, and whether the work splits into parallel streams | opus |
| Developer | the code, the tests and a working build | your session's model |
| Reviewer | verified findings only, each with file, line and a concrete failure scenario | opus |
| QA | evidence per criterion: tests, builds, simulator screenshots | sonnet |
| Grader | pass or fail, a 0-100 score and the exact fixes, from the code and the evidence alone | opus |

Roles save what they learn about a repo (build commands, recurring pitfalls) to their own memory, so later runs start faster.

## What you can rely on

- **Done is written down first.** Every run that builds or tests has a brief with acceptance criteria; QA and the grader check against those and add no requirements of their own.
- **You approve the scope of a feature** before any design or build starts.
- **The grader is independent.** The developer's own account of the work is withheld from it: the read tool refuses it the build artifact and the run's status.
- **A run cannot be reported done with a check missing.** The report tool refuses while a build has no review or QA result, was never graded, or is not the code its last grade judged. The lead runs what is missing, or marks the phase skipped with a reason you see on the board.
- **The tool keeps the code's record, not the roles.** When a build is submitted, the plugin itself takes the tree id of the checkout (the id git gives the code as it is, committed or not) and writes the whole change, new files included, to `change.diff` in the run folder; a fix round's build also writes `fix.diff`, and a grade records the tree it judged. It works on a copy of git's index, so your staged changes and your files are untouched. The report compares those ids, and before shipping the lead is told in one line whether the code is still the code that was graded. Where git cannot be read (no repository, no base to compare with) the run goes on and says what it could not record.
- **Every role starts with the run's facts.** The plugin adds one block to each role's prompt, at most 4,000 characters: goal, criteria, constraints word for word, checkout, diff base, change file, latest tree, round and the grader's fixes. No role has to read the brief or run git to learn them, and the lead cannot retell them wrongly.
- **A failed grade starts a narrow fix round**: only the listed fixes go back to the developer, and the grader always grades again. At most two fix rounds, then the lead stops and tells you what still fails.
- **Only the developer edits files**, plus the lead for few-line fixes and for merging parallel streams. The other roles have no edit tools (they can still run commands, so that they can run tests).
- **The roles that run most have only the tools of their job** (next section), so they start small and cannot wander.
- **Nothing leaves your machine during a run**: no push, PR, tracker move or message. After the report the lead offers them. Ask for it up front ("... and ship it") and the lead does it after a pass: the card to in progress at the start, then the commit, the PR, the card's moves and the repo's review loop, your own way (your `pr-workflow` skill or the repo's CLAUDE.md). It never merges. Where your PR format has room, the PR ends with a Verification section: each criterion, how it was checked and what was seen, with no word about the crew.
- **Your repo stays clean.** Hand-offs go through the crew tools into a run folder outside your repos, `~/.claude/crew/runs/<date>-<time>-<title>/`: task, brief, design, plan, build, review, qa, grade, report, and a status file with the run's times and cost.
- **Your rules win.** What you say, your own CLAUDE.md and the repo's CLAUDE.md rank above the crew's defaults.

## Tools each role gets

A role pays for every tool it carries, on every step, so each role file in `agents/` says what the role gets. No role can start agents, start a run or move its rail.

| Role | File | Tools |
|---|---|---|
| Architect, Reviewer, Grader | `agents/architect.md`, `reviewer.md`, `grader.md` | reading, search, shell and the crew tools, nothing else |
| Developer | `agents/developer.md` | those, plus editing, skills, web, and these servers when you have them: `context7`, `Figma`, `supabase`, `firebase`, `sentry`, the iOS simulator |
| QA | `agents/qa.md` | reading, search, shell, and these servers: the browser, Claude in Chrome, the iOS simulator, `playwright`, `supabase`, `firebase`, `sentry` |
| PM, Designer | `agents/pm.md`, `designer.md` | everything the session has, except editing files, publishing artifacts and the app's own surfaces |

A server on a role's line that you don't have is skipped. A tool is loaded only when a role needs it, but the role is told the name of every tool in its reach at the start, and those names are what costs: every connector in reach adds about 32,000 tokens here (measured below). So the five roles that work on the code name their servers, and PM and Designer, which read trackers, chat and designs under whatever name your connectors have and run once per run, keep everything.

**When a role must use a connector that is not on its line**, two ways. For one task: the lead has every tool, reads the Figma frame, the table or the card itself and puts what the role needs in its brief (the skill tells it to). For good: add `mcp__<server>__*` to the `tools:` line of that role's file. `/mcp` lists your servers; a connector added on claude.ai can have an id for its server name, and a server that a plugin ships is named `plugin_<plugin>_<server>`. There is no setting for this, because Claude Code fixes an agent's tools when it loads the agent file. So the edit lives in your copy of the plugin (a clone you run with `--plugin-dir`, or a fork you install from), and an update of the plugin replaces the file.

After an edit, `node tests/roles.check.mjs` checks every role's file.

## What a run costs

A role pays for every tool it could call, on every step it takes. Measured in a session with many connectors, before roles had tool lists: a reviewer given a prompt that calls no tools started at 86,298 tokens (54 tools defined in full, about 700 more listed by name); an agent with three tools started at 13,602. Each tool call reads that start again, mostly from the cache, so a no-finding review of a small diff cost $1.56 and $1.73 on 17 and 13 tool calls.

The same measurement with tool lists, in the same setup:

| Role | Tokens at start | Tools defined in full | Tool names listed |
|---|---|---|---|
| Reviewer | 18,162 (was 86,298) | 6 (was 54) | 0 (was about 700) |
| Grader | 12,817 | 5 | 0 |
| Architect | 16,702 | 5 | 0 |
| QA | 31,746 | 28 | 71 |
| Developer | 38,637 | 11 | 96 |
| Developer, if it had every connector in reach | 70,267 | 19 | about 660 |
| PM | 72,242 | 39 | about 720 |
| Designer | 72,604 | 40 | about 700 |

The two developer rows are the lesson: with every connector in reach it carries eight more tools in full and about 32,000 more tokens, nearly all of it the list of names. Its own line names four servers present in this setup (Figma, Firebase, Supabase, the simulator), and that costs about 5,000 tokens over naming none.

The same small bug fix run twice on a demo repo, before and after (version 0.3.0 against 1.0.0, both a first-try pass): the roles cost $4.31 and then $2.15, the whole run $5.97 and then $3.99. The lead's own cost did not fall.

To measure a role in your own setup, after the plugin reloads: ask Claude to spawn `crew:reviewer` with the prompt "Reply OK. Call no tools." and read its tokens on its line in the board's crew list.

## The board

It opens beside the chat when a run starts; `/crew-board` shows or hides it. At the top: the run's title, repo, start time and cost (lead, agents, by role). Under it the crew stands on a stage, one character per role: the lead in a captain's cap, the PM with a flag, the designer in a beret, the architect in a hard hat, the developer in headphones, the reviewer with a magnifier, QA in safety goggles and the grader in a mortarboard (any other agent gets a plain figure). The one at work bobs under a speech bubble that says what it is doing; a role that is done wears a check, one that stopped a cross, and one that goes quiet turns amber, then red. The grader holds up the latest score. Then the phases as a rail with the time each took, and an estimate once a phase has really finished. The acceptance card says whether the work is ready, lists every criterion with how it is checked and a QA and a Grade column, puts QA's and the grader's words under the criterion they are about, and warns when the code has changed since the grade. "The story so far" lists what each role handed in, newest first. Last, the crew list: one line per agent with its model, round, tools, time, a warning when it goes quiet, tokens as in / out / cache reads, and cost. A one-line band above the prompt shows progress while agents work.

Costs are estimates at API prices (`PRICES` in `hooks/board.ts`).

## Options

Set them on the plugin's own settings screen (it is shown at install; later, where you manage plugins), or under `pluginConfigs` in `~/.claude/settings.json`.

| Option | What it does | Default |
|---|---|---|
| Open the board when a run starts | off: the board opens only with `/crew-board` | on |
| Where runs are saved | keep it outside your repos | `~/.claude/crew/runs` |
| Standing notes for every role | text each role gets with its brief: where your tracker reader lives, rules that hold in all your repos | none |
| Time zone | an IANA zone for the board's times and the run folders' names | this computer's zone |
| Word shown after times | for example the place whose time it is | none |

## When to use it, and when not

Use it when a change is worth a second and third pair of eyes: features, risky fixes, anything touching money, data or sign-in. A one-line change or a question is faster in a plain session. A full L run is several agents on strong models: expect it to cost many times a plain session, and to pay for itself only when the review and grading catch something.

## Developing

```
claude plugin validate <this folder>
claude plugin test <this folder>
node tests/roles.check.mjs
```

The last one checks the roles' tool lines (the plugin tests cannot read files). The state, the facts block and the drawing live in `hooks/board.ts` with no I/O, so the tests call them directly; `hooks/avatars.ts` draws the role characters; `hooks/git.ts` is the git work (the tree id, the change file) and keeps no state; `hooks/register.tsx` wires both to the engine; `agents/` and `skills/run/SKILL.md` are the roles' and the lead's instructions.

## Licence

MIT, see [LICENSE](LICENSE).
