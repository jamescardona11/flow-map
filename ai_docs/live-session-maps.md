# Live maps of Claude Code sessions

Goal: every Claude Code session has one map that fills itself with the decisions and changes of the session, and a resumed session
finds its map again instead of making another.

## Shape

1. A `SessionStart` hook runs `flowmap.py live <folder> --start`. It finds or starts the map of the session and prints nothing.
2. `Stop` (`--notify`), `SessionEnd` and `PreCompact` (`--final`) leave a notice in `live/queue/<session id>.json` and start the drainer
   (`--drain`, one detached process) if none runs. A notice only counts turns; `--final` makes the update due at once.
3. The drainer updates a session when it has been quiet for 90 s (`FLOW_MAP_LIVE_IDLE`), has had 8 turns without an update, or is ending.
   It condenses what is new in the transcript to what the person and the assistant said (never what a tool returned) into
   `live-delta.md`, runs a headless `claude -p --model sonnet` that may only read and edit inside the map folder, puts back every item
   marked `"pinned": true`, checks the result with the builder and builds the map. The rules the model follows are in
   `skill/references/live-session.md`. The run loads no MCP server (`--strict-mcp-config`), so no run pays for their tool schemas. It leaves when no session is waiting.

The hooks never ask a model for anything: they must be fast and must not fail the session. The map is filled by another Claude run,
one at a time for all sessions, and never by the session it follows. It does not need the app to be open.

A decision that changes is not deleted: it gets `status: replaced` and `replaced_by`, and the viewer and the page of the piece say so.

## Control, cost and size

The **Sessions** menu of the top bar (any map) is where the person decides. It writes `live/control.json`, which the drainer reads before each
round: `paused`, `budget_usd` (per day, all sessions; default 0, which is no limit) and `follow` (a session set to `false` is not followed). A paused or unfollowed
session is not read: its offset moves to the end of the transcript, so following it again starts from there and not from a backlog.
Every run reports its cost; `live/spend.json` keeps the day's total and the registry keeps `spent` and `runs` for each session. At a budget the person set, the
drainer stops for the day and writes one line in `drain.log`. One run is also limited by `--max-budget-usd 1`.
When a local Claude login exists and no external route is enabled (`ANTHROPIC_BASE_URL`, Bedrock, Vertex, Foundry, Mantle or Anthropic AWS), the run does not get `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` or `CLAUDE_CODE_OAUTH_TOKEN`: it uses the login, not a key left in the shell.
The run passes `--no-session-persistence`, so it leaves no transcript in `~/.claude/projects` and does not fill the `claude --resume` list (the cost is read from the JSON output); with `FLOW_MAP_DEBUG` set to any non-empty value the flag is left out, so a run can be inspected afterwards.

Four more things keep the drainer from hurting the machine, wasting runs or losing work:

- **A busy machine holds the updates.** Before the first run of a round the drainer reads the 5-minute load average; above `MAX_LOAD_PER_CORE` (2, or
  `FLOW_MAP_LIVE_MAX_LOAD`) for each core, no run starts and the drainer looks again every `BUSY_POLL_SECONDS` (60). It is not a failure: the notice and the
  text stay, and it says so once in `drain.log` when the machine gets busy and once when it is calm again. Only the load is read: macOS keeps swap used after
  the pressure is gone, so swap would hold the updates for ever. Why: in one day a Gradle build, a `git gc` and the removal of worktrees put the load at 231 while the drainer kept starting
  runs of about 400 MB each.
- **An item a little over the limit is cut, not retried.** After a run, an item of a section of the node `session` that is 1 to `TRIM_MARGIN` (60) characters over
  the 200 of the limit is cut by code at a word and ends with `…`; the run is not asked again. Why: 16 refused updates had an item of 201 to 209 characters, and each retry was
  a whole Claude for a few words (the retries cost US$58). An item further over still fails and the run is told, because cutting it would lose what it says.
- **A sleep of the machine is not a failure.** The timeout of a run does not count the time the Mac sleeps and the clock does. A run that failed and lasted over
  1.5 times `RUN_TIMEOUT` is taken as interrupted by a sleep: `drain.log` says so, the update is tried again later and no failure is counted, so it can never become a
  dead letter for that. Why: 4 of the 7 runs that lasted over 5 minutes in a week ended at the very second the Mac woke (`pmset -g log`) and found no network.
- **A part that is given up is a dead letter.** When a refusal, a run budget or `MAX_FAILURES` failures give up a part of a transcript, the file
  `<data>/live/dead/<session id 8>-<seq>.json` keeps what was lost: `session`, `folder`, `why`, `attempts`, the condensed text (`delta`) and `from_offset`/`to_offset` in the
  transcript. `flowmap.py live <base> --retry-dead <file name>` puts it back: the offset of the session goes to `from_offset` and a final update reads that part again.
  The **Sessions** menu of the app shows both: a line when the machine is holding the updates (from `live/status.json`), how many maps wait, and the list "Parts given up" (title, why,
  tries and time, never the text of the conversation) with a **Try again** button that calls `POST /__flowmap-app/live/retry-dead` with `{name}`, which runs `--retry-dead`.

Two gates keep the drainer from paying for runs that are not worth it. A notice that is not final, with less than `MIN_DELTA_CHARS` (1000) of new
conversation, does not start a run, and neither does one for a session that already had `MAX_RUNS_PER_DAY` (60) calls of the runner today (the
count is `runs_today` in the registry entry and starts again each day; a second attempt after a refused edit counts too). The notice is marked seen but the offset stays, so the next update that runs
reads all the text that was held. A final notice (session end, compaction, the "Update summary" button) always runs. Both numbers are constants at
the top of `live.py`. Every call of the runner, and every notice that was held, adds one line to `<data folder>/live/runs.jsonl` (one JSON object per line):

| Field | Meaning |
|---|---|
| `at` | local time, to the second |
| `session` | the first 8 characters of the session id |
| `final` | whether the update was a final one |
| `delta` | characters of new conversation |
| `cost` | US dollars the call reported (0 if none) |
| `ok` | the update was accepted |
| `changed` | `pieces.json` has other content after the run |
| `seconds` | duration of the call |
| `attempt` | 1, or 2 for the retry after a refused edit |
| `unresolved` | only when the prompt had a Checkpoint block and the update was accepted: how many of its finding lines still hold |
| `skipped` | only on a held notice: `thin` (under `MIN_DELTA_CHARS`) or `cap` (`MAX_RUNS_PER_DAY` reached). Such a line has only `at`, `session`, `final` (always false), `delta` and `skipped` |

Use it to decide the next limits.

The map is a state, not a log: it answers what is being built now (`title` and the summary of the node `session`), which parts of the system
it touches, what is decided and what is open. The model prunes as well as adds: a fixed risk or a finished decision gets `status: done`, what is
no longer true gets `status: outdated`, a stale node is renamed, and an update that is the last of the session (SessionEnd, PreCompact or
"update now") asks for a consolidation of the whole map. Whatever the model removes goes to `pieces.archive.json`, so pruning loses nothing.
The dates are kept by code, not by the model: after each accepted update every node, decision and risk that is new or changed gets today as
`confirmed`, one that did not change keeps its date (or gets today if it had none), and a malformed or future date written by the run goes back
to the old value. A `done` or `outdated` decision or risk whose `confirmed` is more than `DONE_KEEP_DAYS` (14) days old goes to the archive in
the same update, unless it is pinned or another decision still points to it with `replaced_by`; a node never does. The walkthrough "sesion" (a step per change) is not kept: the
Changes view already holds that history. The run may keep one walkthrough for each thread (its subject tag): at most 3, with at most 6 steps each, rewritten when the thread moves (a map made before this rule may hold longer ones, and the next accepted update archives their oldest steps). A subject is a tag on a node, and `cambiado` marks a node the session changed.

Checkpoints (`skill/scripts/checkpoint.py`, pure functions) tell the run what to look at again, with no model and no cost. Before a run, up to 5
lines (12 in a final update, `CHECKPOINT_LINES_FINAL`) go into the prompt as a "Checkpoint" block. The findings keep 3 of the lines (`FINDING_LINES`) when there
are that many, and a change of the node `session` leaves nothing to revisit: before this, in 21 of 49 maps the block was 5 `revisit` lines and the run was told 63
of 628 findings, none of the 40 `drift`. The block holds: first the items the previous accepted update left to revisit (`review` in the registry entry:
the pieces joined by an edge to a node that update added or changed, and the decisions and risks that name one, oldest `confirmed` first), then the
findings, one line for each item. The findings come first of each kind, then the second of each kind, and so on, in this order of kinds: `missing`,
`untagged`, `drift`, `unexplained`, `long`, `stale`, `duplicate`, `orphan`. So a map with many long texts still tells the run about its untagged items. No block when there is nothing to say. `undated` and `hub` are only for
`flowmap.py pieces <folder> --lint`, which a person runs: the stamp dates every item, and a session map is a hub of the node `session` by design.
An accepted update that had a block adds `unresolved` to its line of `runs.jsonl`: how many of the finding lines still hold. Nothing is forced on the run.
The block is the line "Checkpoint (found by code in this map; fix each one the new text touches, or re-confirm it with today's date in `confirmed` when it still holds):"
followed by one `- ` line for each item, at most 5 (`CHECKPOINT_LINES`; 12 in a final update). A line from `review` reads `revisit <list>/<id>: it is joined to a piece that changed in the last update`;
a finding reads `<kind> <list>/<id>: <why>` (the kinds above). A `review` item that no longer exists is left out, and an item gets one line only: when an item to revisit also has a finding, the finding line is the one shown and
the revisit line is left out (its slot goes to the next item of `review`), because a revisit line only says the item is joined to a piece that changed, and a finding says what is
wrong and what to do. An item with findings of several kinds gets the line of the kind that comes first in the order above. Before this, a revisit line hid the finding of its item: in a real run a thread of 8
pieces with no walkthrough was shown as `revisit` only, and `unresolved` was 0 though the finding held.
The five kinds that keep a live session map readable and true:
`missing` (a map with no node `session`, so not a live session map: there the node `session` is the summary): it has a node and no node with the id `resumen`; the line is `missing nodes/resumen` and its text says to add a piece
titled "Resumen" with four sections. `long` (a map with the node `session`): a node, decision or risk that is active and has a `summary`, `why`, `rejected`,
`cost` or `mitigation`, or a section item, of more than 200 characters (`TEXT_MAX`, the limit of `live-session.md`); one line for each item. Item titles are not checked.
`untagged` (a map with the node `session`): the map has two or more subjects, and an active node, decision or risk has none. The subject is the first of its `tags`
that is not `cambiado`; `session` and `resumen` are exempt. A map with one subject or none gets no `untagged` line.
`drift` (a map with the node `session`): an active decision or risk names a node (in its `nodes`) whose `confirmed` date is later than the item's own, so the node changed after
the item was last confirmed and the item may no longer be true. The line names the first such node and both dates, and asks the run to set the item `outdated` or `replaced`, or to confirm it with today's date.
An item with no valid `confirmed` date is not drift (it is `undated`), and a node that does not exist is ignored. `review_set` already puts the decisions and risks that name a node changed in the last
update into the review lines, so it covers the same-day case; `drift` is the cross-day complement, and it does not fire when the node and the item have the same date. A `drift` line counts in `unresolved` while the item still has it.
`unexplained` (a map with the node `session`): a thread is the set of active nodes that share a subject (the first tag that is not `cambiado`); the untagged nodes form one thread together, and `session` and `resumen` belong to none.
A thread of 6 nodes or more (`THREAD_MIN_NODES`) that no walkthrough step names (`steps[].piece`) is unexplained, and the map gets one line for the largest of them (the first in the map on a tie), on the first node of the thread, so one thread at a time and the block is not crowded.
The line reads `the thread «<subject>» has N pieces and no walkthrough` (or `the N pieces with no subject tag have no walkthrough`), and asks for one walkthrough of at most 6 steps along real edges (`piece` and `from` joined by an existing edge), in the order of `live-session.md`: baseline, diagnosis, change, measurement, what is open.
It resolves when a step names any node of the thread, and there is none when the map already holds 3 walkthroughs (`MAX_WALKTHROUGHS`, kept in `checkpoint.py` and read by `live.py`, which imports it). Why: across 48 real maps there were 5 walkthroughs and 526 nodes; the rule allowed them and nothing said when one was missing. An `unexplained` line counts in `unresolved` while it holds.
After an accepted update, `review` is worked out again from the map as it was before the run and as it is after it.

The task list of the session is kept by code too (`skill/scripts/tasks.py`). A session that uses `TaskCreate` and `TaskUpdate` leaves every change of its
task list in the transcript; before each run the updater reads what is new of them into `tasks.json` of the map folder (from the start of the transcript, with
its own offset; 1.3 GB took 3.4 s the first time) and writes the list as the last section of the node `session`, «Tareas (N de M hechas)»: the open tasks (at most
15, those in progress first), then the last 5 done, marked `✓`. The run gets the same list in its prompt, with the request to set `done` on a risk or decision
that a done task closes, and after the run the code writes the section again, so the run cannot change it. What is pending and what is done in that section is
never a judgement of the model. Limits: a session with no task list has no section (10 of the 52 sessions of the first days had one); a task number that comes
again means the session began a new list, and the ledger then keeps only the new one; a task made inside a subagent is not counted; the subject of a task is
copied as the session wrote it, cut at 200 characters.

An update that the person asks for (`flowmap.py live <folder> --update <session id>`, the "Update summary" button) also runs when nothing new was said: it is how
a map made under older rules is put in order. `request_update` writes `tidy_seq` in the notice. A session end or a compaction with nothing new still pays for no run.
Before such a run the code empties every section of the node `session` that is over 5 items or holds a text over 200 characters (not the task list) and puts the old
items at the end of `live-delta.md`, under "Old items of «title»". The run is told which sections were emptied and writes each again; it does not have to quote a long
text to replace it, which is what made a tidy-up dear. A section that comes back empty is a problem the run is told once (one over the limits is one too, in every update: see below); if it fails again
the map goes back as it was. When the update stands, the old items go to `pieces.archive.json` under `sections`. Measured on a copy of the largest map (291 KB,
sections of 17, 21, 17 and 20 items, one item of 8,250 characters): without this step US$0.93 and 5 minutes, and the worst section stayed as it was; with it
US$0.59 and 2 minutes, four sections of 5 items under 165 characters, and 2 decisions set to `done`.

A map keeps 15 decisions, 12 risks, 10 terms and 10 cards; the rules ask the model for 10, 8 and 8. The overflow goes to `pieces.archive.json` (the finished
first: replaced, done, then outdated decisions and done, then outdated risks, the oldest `confirmed` first; then low risks first; pinned items stay), so that the file the model reads and is paid for stays small. Walkthroughs go the same way: past 3, the oldest go whole under the key `walkthroughs`, and past 6 steps in one, its oldest steps go under `steps`. A code anchor with no pattern is
dropped by code. If `pieces.json` is not valid JSON it is put back from `pieces.lock.json`, and an error during an update restores the file.
A session that began before its map starts from the last 150 KB of its transcript, and the transcript is read in chunks.

Which limits the code checks. The rules in `references/live-session.md` ask for more than the code enforces:

- Enforced by code: at most 40 nodes (`MAX_NODES`; an update with more is refused and the run is told to merge nodes); the list sizes above (15, 12, 10, 10; the
  overflow goes to the archive, it is not refused); 3 walkthroughs (`MAX_WALKTHROUGHS`) with 6 steps each (`MAX_STEPS_PER_WALKTHROUGH`), the overflow archived; at most 2 `lines` on a node card (the check of the builder);
  at most 5 items (`SECTION_ITEMS`) of at most 200 characters (`checkpoint.TEXT_MAX`) in each section of the node `session` that the run wrote (`_section_problems`): a section whose items
  differ from what the run was given, other than the task list, is a problem if it breaks either limit, and it is reported like any other (one retry, then the map goes back as it was). A section the run
  left as it was is never a problem, even over the limits: a map made under older rules keeps updating, and a tidy-up is what puts it in order.
- A guide, not checked: a `title` of 60 characters, a text of 200 characters anywhere else (nodes, decisions, risks: the checkpoint block only reports them), "stay under 25" nodes, and the 10, 8 and 8
  decisions, risks and terms.

## What was measured

A real run on a made-up conversation of 6 messages took 30 s and cost about US$0.14. In use it was different: in the first morning
68 runs cost US$26 (US$0.38 each), because the model read the whole `pieces.json` each time and one map had grown to 406 KB (162 decisions) and
broke. The limits, the archive, the start from the tail and the budget exist because of that. Measure with real sessions, not with a short one.

## The registry

`<data folder>/live/index.json` maps a `session_id` to one entry. All writes are done by `skill/scripts/live.py` under the registry lock;
the app only reads it (`src/live-registry.ts`). The fields of an entry:

| Field | What it holds | Who writes it |
|---|---|---|
| `folder` | the map folder of the session | `ensure`, when the session first appears |
| `cwd` | the working folder of the session | `ensure`, at the same time |
| `created` | time (seconds) the entry was made | `ensure`, at the same time |
| `transcript` | path of the transcript file | `ensure`, on every `--start` and every notice |
| `last_seen` | time (seconds) of the last hook call; the app sorts sessions by it | `ensure`, on every `--start` and every notice |
| `title` | the title shown for the session: `name · topic` | `ensure` first; then the title refresh on each notice, and the update when it is accepted |
| `name` | the name the person gave the session in Claude Code (`custom-title` of the transcript) | the title refresh on each notice |
| `generated` | the topic part of the title that the run wrote on the map (without `name`); it wins over the `ai-title` of the transcript | the update, when it is accepted |
| `spent` | US dollars spent on this session | the cost bump, after each runner call that reports a cost |
| `runs` | number of runner calls that reported a cost (not the same as `runs_today`) | the cost bump, at the same time |
| `runs_today` | `{day, n}`: calls of the runner today for this session; starts again each day; feeds the run cap | the drainer, once per attempt (a retry counts) |
| `done_seq` | the last notice number that was handled; the notice file `queue/<id>.json` holds the newest one, and a session with `seq` above `done_seq` waits | the drainer |
| `offset` | byte position in the transcript up to which text was read | the drainer (a held notice keeps it; a paused or unfollowed session moves it to the end) |
| `failures`, `retry_at` | failed updates of the same part of the transcript, and the time (seconds) before which no retry runs | the drainer |
| `review` | the items the last accepted update left to look at again, as `"<list>/<id>"` (for example `nodes/auth`), at most 5 | the update, when it is accepted (`checkpoint.review_set`) |

If the registry is lost, the hook finds the map again by the first 8 characters of the id, which end the name of every session folder. A resumed session keeps its `session_id` (checked in 32 transcripts of this repository that span more
than one day), so `source: resume` needs no special case.

## Where things are stored

The data folder is `~/.flow-map`, or `FLOW_MAP_HOME` when it is set (`live.py` and `src/data-dir.ts`).

| Place | Holds |
|---|---|
| `<data>/live/index.json` | the registry above (`index.json.lock` is its lock) |
| `<data>/live/queue/<session id>.json` | the notice of a session: `seq`, `last`, `final`, `final_seq`, `transcript`, `base` |
| `<data>/live/control.json` | what the person chose in the Sessions menu: `paused`, `budget_usd`, `follow` (written by the app) |
| `<data>/live/spend.json` | `{day, usd}`, the day's total, and `hit` once the budget stopped the drainer |
| `<data>/live/runs.jsonl` | one line for each runner call or held notice (see above) |
| `<data>/live/drain.log`, `hook.log` | drainer messages; errors of the hooks. `drain.lock` is the lock of the drainer |
| `<data>/live/status.json` | `{busy, since}`: why the drainer is holding the updates (`busy` is the reason, or null when the machine is calm); written when that changes, read by the Sessions menu |
| `<data>/live/dead/<session id 8>-<seq>.json` | a part of a transcript that was given up, with its text and why (see "Control, cost and size") |
| `<data>/recents.json` | the maps the app opened before, `[{path, title}]`, most recent first |
| `<data>/sessions/<key>.json` | the link of a map folder to a Claude Code session (a credential; see `reference.md`) |
| `<data>/maps/sessions/<date>-<folder>-<id 8>/` | the default folder of each session map (the hook installer's `--folder` can change it) |

A map folder holds:

| File or folder | Holds |
|---|---|
| `map.json` | the map; the source of truth for a map of screens, built output for a map of pieces |
| `pieces.json` | the source of a map of pieces (the live updater edits it) |
| `pieces.lock.json` | the state of the last build: accepted code, last accepted source, change log |
| `pieces.archive.json` | what the live updater took out of `pieces.json`; only appended to, nothing reads it back |
| `tasks.json` | the task list of the session and the place of the transcript it was read up to (live maps whose session keeps a task list) |
| `screens/`, `trees/` | captures and their accessibility trees |
| `history/` | the "before" of a changed screen and every replaced capture |
| `temp/` | annotations written by the app (`annotations.json` and crops) |
| `layout.json`, `groups.json` | positions and groups the person made in the app |
| `live-delta.md` | the new conversation for one run; made before it and removed after (live maps only) |

The full list of the folder is in `skill/references/schema.md`.

The start page lists maps through `src/catalog.ts`. It joins four sources, each folder once: the registry (these are the "session" maps), `recents.json`, and a scan of the
folders in `<data>/maps/` and in `<data>/maps/sessions/`. A folder with no `map.json` is left out. The kind shown is `session` for a registry folder, `pieces` when
the folder has `pieces.json`, and `screens` otherwise.

## Rules the code keeps

- `FLOW_MAP_LIVE` in the environment makes the hooks do nothing. The headless run sets it; without it that run would start its own
  hooks, and those would start more runs.
- A refused edit ends a `claude -p` run with exit code 0. The run asks for JSON output and any `permission_denials` count as a failure.
  Claude Code treats `~/.claude/` as sensitive and refuses edits there: keep the maps outside it (they live in `~/.flow-map/`).
- A run that exits with an error logs why in `drain.log`, in at most 300 characters: its stderr when it has text, else what the JSON on its stdout says (`subtype` and
  `result`, `error` or `errors`: with `--output-format json` the CLI writes the error there and stderr stays empty), else the start of stdout. The prompt is never logged.
- A failed update puts `pieces.json` back as it was and tries again later; after 3 failures that part of the transcript is skipped.
- A hook error goes to `<data folder>/live/hook.log`, never to the screen: what a `SessionStart` hook prints enters the context of the
  session.
- Two sessions that start together change the registry one after the other (`flock`).

## Settings

Claude Code reads hooks from `settings.json`; the skill never edits it. The person runs `tools/install-live-hook.py --apply`, which adds
the four hooks (with a copy of the file first) or points the ones that exist at a new folder.
