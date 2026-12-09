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
- **A run cannot be reported done with a check missing.** The report tool refuses while a build has no review or QA result, was never graded, or changed after its last grade. The lead runs what is missing, or marks the phase skipped with a reason you see on the board.
- **A failed grade starts a narrow fix round**: only the listed fixes go back to the developer, and the grader always grades again. At most two fix rounds, then the lead stops and tells you what still fails.
- **Only the developer edits files**, plus the lead for few-line fixes and for merging parallel streams. The other roles have no edit tools (they can still run commands, so that they can run tests).
- **Nothing leaves your machine during a run**: no push, PR, tracker move or message. After the report the lead offers them. Ask for it up front ("... and ship it") and the lead does it after a pass: the card to in progress at the start, then the commit, the PR, the card's moves and the repo's review loop, your own way (your `pr-workflow` skill or the repo's CLAUDE.md). It never merges. Where your PR format has room, the PR ends with a Verification section: each criterion, how it was checked and what was seen, with no word about the crew.
- **Your repo stays clean.** Hand-offs go through the crew tools into a run folder outside your repos, `~/.claude/crew/runs/<date>-<time>-<title>/`: task, brief, design, plan, build, review, qa, grade, report, and a status file with the run's times and cost.
- **Your rules win.** What you say, your own CLAUDE.md and the repo's CLAUDE.md rank above the crew's defaults.

## The board

It opens beside the chat when a run starts; `/crew-board` shows or hides it. It shows the run's title, repo, start time and cost (lead, agents, by role); the phases as a rail with the time each took; an estimate once a phase has really finished; a card per agent (role, model, what it is doing now, tools used, a warning when it goes quiet, tokens as in / out / cache reads, cost share, what it reported); every criterion with how it is checked and what QA and the grader found; the review and grade history; and the artifacts. A one-line band above the prompt shows progress while agents work.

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
```

The state and the drawing live in `hooks/board.ts` with no I/O, so the tests call them directly; `hooks/register.tsx` wires them to the engine; `agents/` and `skills/run/SKILL.md` are the roles' and the lead's instructions.

## Licence

MIT, see [LICENSE](LICENSE).
