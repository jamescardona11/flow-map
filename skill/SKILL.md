---
name: flow-map
description: Creates and maintains the folder of a map that the Flow Map app opens, for three tasks. (1) Understand a system or flow, as a map of pieces (architecture, a complex problem, preparing to explain it). (2) Capture the screens of a web or mobile app with Playwright, agent-device or argent, as a screen-flow map with screenshots and edges; update it after a screen changed, compare it with a redesign, read the annotations the user left. (3) Follow a live session of Claude Code, as a map of each session. Use it for a "feature map", "flow map", "screen map", "user flow with screenshots", "see all the screens", "navigate the app visually", "explain this architecture", "update the map", or to walk through an app to get it mapped. Not for reproducible e2e tests, exploratory QA that reports bugs, or app videos.
---

# flow-map

A map = a folder with `map.json`, `screens/*.png` and supporting files. **This skill only creates and maintains that folder.** Viewing it, arranging it, commenting on it and asking Claude for changes is done by the **Flow Map** app (the `flow-map` command): the skill and the app share only the map folder, nothing else. The `scripts/flowmap.py` CLI registers, updates and validates, so a map is never edited by hand. In the examples, `flowmap.py` is `python3 ~/.claude/skills/flow-map/scripts/flowmap.py`.

## Before touching the app

1. **Pick a tool** by platform: web → Playwright; mobile → agent-device first, argent as a fallback. Details in `references/capture-backends.md`.
2. **Define the folder**: `flow-map/<feature>/` at the project root (or the one the user asks for). `flowmap.py init <folder> --title "..." --platform web|ios|android`. If the folder already holds a map (`map.json`) and the person asks for a map of the same thing, ask once whether to update that map or create another. To create another, run `flowmap.py sibling <folder>` and use the folder it prints. Never overwrite or delete the existing map.
3. **Agree on the scope** with the user: which flows, with which account/data, and what is off limits. Exploring without this is what breaks real data.
4. **Actions forbidden by default**: deleting, paying, subscribing, sending messages or emails, signing out, resetting data. They are done only if the user authorizes them in this session. A paywall or a system permission is recorded as the limit of the flow; it does not prove the protected feature works.
5. **Use test accounts and data.** The map stores full screenshots and the full accessibility tree, with all the visible text. If the app shows real people's data (in health, patients), do not capture it or share the folder without reviewing it.

## Pick the task

### Understand a system or a flow (a map of pieces)

The boxes are pieces (a service, a store, a client), not screens. Use it for an architecture, a complex problem, or to prepare to be asked about it. **Settle the claim, the scenario and the reader with the person before you draw anything**, then write `pieces.json` and build. Steps: `references/understand.md`. Shape of every field: `references/pieces.md`.

### Capture the screens of an app (a screen-flow map)

Capture each stable screen with Playwright or agent-device, register it, keep it up to date after a change, compare it with a redesign, write HTML mocks, read the user's annotations, and link a session so the user can ask for changes from the app. Steps: `references/screens.md`. How to capture with each tool: `references/capture-backends.md`. Every command and the format of the folder: `references/schema.md`.

The app can send what the user types in the map to **this** session (`flow-map link <folder>`). Never link on your own: ask once and wait for the yes. How, and the settings block to show the user: the section "Link this session to the app" of `references/screens.md`.

### Follow a live session

`flowmap.py live <folder> --start` is a `SessionStart` hook: it reads the session as JSON on stdin, finds the map of that session in the registry (`live/index.json` of the Flow Map data folder) or starts one in `<folder>`, and prints nothing. A resumed session gets its own map back; the app lists them in its list of maps. Never run it by hand and never edit `settings.json` for the person: give them the script to run (`tools/install-live-hook.py`, see `ai_docs/live-session-maps.md`). Three more hooks (`--notify`, `--final`) and a detached drainer (`--drain`) fill the map from the transcript with a headless Claude run; the rules that run follows are in `references/live-session.md`. A decision that changed is marked `status: replaced`, and an item with `"pinned": true` is never changed by that run. The person chooses which sessions are followed, pauses everything and sets the budget of the day in the **Sessions** menu of the app.

## What this skill does not do

- It does not show or serve the map: that is the Flow Map app.
- It does not decide for you which actions are safe: that is step 4 of "Before touching the app".
- It does not guarantee full coverage of an app: whatever is unexplored is left as `frontier` or simply absent. Say so when delivering.

