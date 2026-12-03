# 13: The map of a session opens on the story of what happened

## Story
As a person following a Claude session, I want the session map to open on the story of what happened, so that I follow a session the same way I read a system.

Requires: #1
UI: decided → `ui/boards/MapLevels.html`, state `historia` of the session map: the same story view as a system map; nothing new is drawn.

## Acceptance criteria
- [ ] Given the source of a session map that names a story (a walkthrough of its own and a claim), when the map is built, then `map.json` keeps the story; and the check asks nothing of the steps of that story about code (`code` or `no_code`) and nothing of its pieces about a sequence (`no_diagram`), because the work of a session happens outside the code of the map, while the other rules of a story (at most twelve steps, no condition word in a title) still hold.
- [ ] Given a session map that keeps its story, when the reader opens it, then it opens on the story, with the replay, the failing steps and a click on a piece, as a system map does; a session map with no story opens as today.
- [ ] Given a session whose map names a story, when the updater trims the old history of the map, then the walkthrough the story names is kept whole: it is not archived and it is not cut to the newest steps.

## Plan
- Skill: `build` writes `story` into `map.json` for a session map as it does for a system map (it still writes `kind: "system"` only for the latter). The check lets a session map's story pass without `code`/`no_code` on its steps and without `no_diagram` on its pieces; the rest of the story rules stay. Session pages and the sequence of a piece stay as today (no new section on a session page).
- App: the story view opens when the map has a story (`DATA.story` and its walkthrough), not only when `kind` is `system`.
- Live updater: `compact` skips the walkthrough that `story.flow` names, whatever its id, when it archives old walkthroughs and cuts old steps. The instructions of the update run (the prompt of `live.py` and the note of pieces in the app) gain the shape of the story: `story: {flow, claim}` on the source, a walkthrough of at most twelve steps telling one case with no branches. The run itself (a headless `claude -p`) is not exercised by tests: this part is verified by reading.
- The two example stories already carry a `story` and no `session` key, so they stay system maps; no example changes.

## Out of scope
- Making the updater write a good story: only its instructions say how; no change to when or how often it runs.
- A new kind `session` in `map.json`, or removing `kind` from `map.json`.
- Marking failing steps by the updater, or the atlas of a session.
- The pages of a session (no checklist, no diagrams) and the other pieces of the live updater (hooks, queue, registry, drainer).

## Suggestions (your call)
- The story view reads `DATA.story` and the walkthrough only; if it never reads `kind`, nothing else decides what a map is.

## Decisions
- r15-session-exempt: a session map's story is exempt from `code`/`no_code` and `no_diagram` (supervisor, `--yolo`; the run that fills a session map is told it cannot read the code, so without the exemption every step it writes is refused; set aside: keeping the rules and asking the updater to write a reason on every step).
- r15-no-kind-needed: the viewer opens the story on `story` alone; `kind` stays in `map.json` as it is (supervisor, `--yolo`; resolves the open review item BE4 by its recommendation without touching existing maps).
- r15-story-kept-whole: `compact` leaves the story's walkthrough alone (assumption: a story is read as a whole; the window of six steps would break the claim).
- r15-live-not-run: the updater's headless run is not exercised; its instructions are changed and checked by reading (assumption: no test can run a real `claude -p`).
- r15-same-rules: the twelve-step limit and the condition-word rule apply to a session story too (assumption: they are about readability, not about code).
- r15-story-outside-cap: the story's walkthrough takes no place among the three newest walkthroughs, as `sesion` takes none (supervisor, `--yolo`, answering the executor; set aside: it takes one of the three places).
- r15-story-beats-sesion: a story named `sesion` is kept whole; the story wins over the rule that drops the `sesion` walkthrough (supervisor, `--yolo`).
- r15-header-tools: with the story open on a session map the header tools are hidden as on a system map, so the Changes view is one click away through Atlas (reported as a risk, not changed; the open review item SP2).
