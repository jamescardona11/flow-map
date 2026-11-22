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

## What was measured

A real run on a made-up conversation of 6 messages (not in a protected folder) took 30 s, cost about US$0.14 with Sonnet, and wrote the
replaced decision, the open risk, three steps and the title. Updates are the cost of the feature: the quiet time and the turn limit
exist to keep them few.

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
