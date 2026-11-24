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

Two gates keep the drainer from paying for runs that are not worth it. A notice that is not final, with less than `MIN_DELTA_CHARS` (1000) of new
conversation, does not start a run, and neither does one for a session that already had `MAX_RUNS_PER_DAY` (60) calls of the runner today (the
count is `runs_today` in the registry entry and starts again each day). The notice is marked seen but the offset stays, so the next update that runs
reads all the text that was held. A final notice (session end, compaction, the "Update summary" button) always runs. Every call of the runner, and
every notice that was held, adds one line to `live/runs.jsonl`: time, session (8 characters), `final`, `delta` (characters of new text), `cost`,
`ok` (the update was accepted), `changed` (`pieces.json` has other content after the run), `seconds` and `attempt`; a held notice has `skipped`
(`thin` or `cap`) instead of `cost`, `ok`, `changed`, `seconds` and `attempt`. Use it to decide the next limits.

The map is a state, not a log: it answers what is being built now (`title` and the summary of the node `session`), which parts of the system
it touches, what is decided and what is open. The model prunes as well as adds: a fixed risk or a finished decision gets `status: done`, what is
no longer true gets `status: outdated`, a stale node is renamed, and an update that is the last of the session (SessionEnd, PreCompact or
"update now") asks for a consolidation of the whole map. Whatever the model removes goes to `pieces.archive.json`, so pruning loses nothing.
The dates are kept by code, not by the model: after each accepted update every node, decision and risk that is new or changed gets today as
`confirmed`, one that did not change keeps its date (or gets today if it had none), and a malformed or future date written by the run goes back
to the old value. A `done` or `outdated` decision or risk whose `confirmed` is more than `DONE_KEEP_DAYS` (14) days old goes to the archive in
the same update, unless it is pinned or another decision still points to it with `replaced_by`; a node never does. The walkthrough "sesion" (a step per change) is not kept: the
Changes view already holds that history. A subject is a tag on a node, and `cambiado` marks a node the session changed.

Checkpoints (`skill/scripts/checkpoint.py`, pure functions) tell the run what to look at again, with no model and no cost. Before a run, up to 5
lines go into the prompt as a "Checkpoint" block: first the items the previous accepted update left to revisit (`review` in the registry entry:
the pieces joined by an edge to a node that update added or changed, and the decisions and risks that name one, oldest `confirmed` first), then the
stale, duplicate and orphan items, one line for each item. No block when there is nothing to say. `undated` and `hub` are only for
`flowmap.py pieces <folder> --lint`, which a person runs: the stamp dates every item, and a session map is a hub of the node `session` by design.
An accepted update that had a block adds `unresolved` to its line of `runs.jsonl`: how many of the finding lines still hold. Nothing is forced on the run.

A map keeps 15 decisions, 12 risks, 10 terms and 10 cards; the rules ask the model for 10, 8 and 8. The overflow goes to `pieces.archive.json` (the finished
first: replaced, done, then outdated decisions and done, then outdated risks, the oldest `confirmed` first; then low risks first; pinned items stay), so that the file the model reads and is paid for stays small. A code anchor with no pattern is
dropped by code. If `pieces.json` is not valid JSON it is put back from `pieces.lock.json`, and an error during an update restores the file.
A session that began before its map starts from the last 150 KB of its transcript, and the transcript is read in chunks.

## What was measured

A real run on a made-up conversation of 6 messages took 30 s and cost about US$0.14. In use it was different: in the first morning
68 runs cost US$26 (US$0.38 each), because the model read the whole `pieces.json` each time and one map had grown to 406 KB (162 decisions) and
broke. The limits, the archive, the start from the tail and the budget exist because of that. Measure with real sessions, not with a short one.

## The registry

`<data folder>/live/index.json` maps a `session_id` to `{folder, title, cwd, created, last_seen, transcript}`. The app reads it to list
the list of maps of the chooser page (labeled as sessions). If it is lost, the hook finds the map again by the first 8 characters of the id, which end
the name of every session folder. A resumed session keeps its `session_id` (checked in 32 transcripts of this repository that span more
than one day), so `source: resume` needs no special case.

## Rules the code keeps

- `FLOW_MAP_LIVE` in the environment makes the hooks do nothing. The headless run sets it; without it that run would start its own
  hooks, and those would start more runs.
- A refused edit ends a `claude -p` run with exit code 0. The run asks for JSON output and any `permission_denials` count as a failure.
  Claude Code treats `~/.claude/` as sensitive and refuses edits there: keep the maps outside it (they live in `~/.flow-map/`).
- A failed update puts `pieces.json` back as it was and tries again later; after 3 failures that part of the transcript is skipped.
- A hook error goes to `<data folder>/live/hook.log`, never to the screen: what a `SessionStart` hook prints enters the context of the
  session.
- Two sessions that start together change the registry one after the other (`flock`).

## Settings

Claude Code reads hooks from `settings.json`; the skill never edits it. The person runs `tools/install-live-hook.py --apply`, which adds
the four hooks (with a copy of the file first) or points the ones that exist at a new folder.
