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
   `skill/references/live-session.md`. It leaves when no session is waiting.

The hooks never ask a model for anything: they must be fast and must not fail the session. The map is filled by another Claude run,
one at a time for all sessions, and never by the session it follows. It does not need the app to be open.

A decision that changes is not deleted: it gets `status: replaced` and `replaced_by`, and the viewer and the page of the piece say so.

## Control, cost and size

The **Sessions** menu of the top bar (any map) is where the person decides. It writes `live/control.json`, which the drainer reads before each
round: `paused`, `budget_usd` (default 10 per day, all sessions) and `follow` (a session set to `false` is not followed). A paused or unfollowed
session is not read: its offset moves to the end of the transcript, so following it again starts from there and not from a backlog.
Every run reports its cost; `live/spend.json` keeps the day's total and the registry keeps `spent` and `runs` for each session. At the budget the
drainer stops for the day and writes one line in `drain.log`. One run is also limited by `--max-budget-usd 1`.

A map keeps 30 decisions, 20 risks, 20 terms and 30 steps in a walkthrough. The overflow goes to `pieces.archive.json` (replaced decisions
first, low risks first, pinned items stay), so that the file the model reads and is paid for stays small. A code anchor with no pattern is
dropped by code. If `pieces.json` is not valid JSON it is put back from `pieces.lock.json`, and an error during an update restores the file.
A session that began before its map starts from the last 150 KB of its transcript, and the transcript is read in chunks.

## What was measured

A real run on a made-up conversation of 6 messages took 30 s and cost about US$0.14. In use it was different: in the first morning
68 runs cost US$26 (US$0.38 each), because the model read the whole `pieces.json` each time and one map had grown to 406 KB (162 decisions) and
broke. The limits, the archive, the start from the tail and the budget exist because of that. Measure with real sessions, not with a short one.

## The registry

`<data folder>/live/index.json` maps a `session_id` to `{folder, title, cwd, created, last_seen, transcript}`. The app reads it to list
"Claude sessions" first on the chooser page. If it is lost, the hook finds the map again by the first 8 characters of the id, which end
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
