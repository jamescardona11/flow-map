# Live maps of Claude Code sessions

Goal: every Claude Code session has one map that fills itself with the decisions and changes of the session, and a resumed session
finds its map again instead of making another.

## Shape

1. A `SessionStart` hook runs `flowmap.py live <folder> --start`. It finds or starts the map of the session and prints nothing.
2. (Next step, not built) A `Stop` hook writes a small notice into a queue. The worker of the app takes the notices one at a time, reads
   the new part of the transcript and edits `pieces.json` of that map.

The hook never asks a model for anything: it must be fast and it must not fail the session. A model run lives in the app, where a
queue already allows one run at a time.

## The registry

`<data folder>/live/index.json` maps a `session_id` to `{folder, title, cwd, created, last_seen, transcript}`. The app reads it to list
"Claude sessions" first on the chooser page. If it is lost, the hook finds the map again by the first 8 characters of the id, which end
the name of every session folder. A resumed session keeps its `session_id` (checked in 32 transcripts of this repository that span more
than one day), so `source: resume` needs no special case.

## Rules the code keeps

- `FLOW_MAP_LIVE` in the environment makes the hook do nothing. The headless run of the next step sets it; without it that run would
  start its own hooks, and those would start more runs.
- A hook error goes to `<data folder>/live/hook.log`, never to the screen: what a `SessionStart` hook prints enters the context of the
  session.
- Two sessions that start together change the registry one after the other (`flock`).

## Settings

Claude Code reads hooks from `settings.json`; this tool does not edit it. Add one entry under `hooks.SessionStart`:

    {"hooks": [{"type": "command", "command": "python3 ~/.claude/skills/flow-map/scripts/flowmap.py live ~/.flow-map/maps/sessions --start"}]}
