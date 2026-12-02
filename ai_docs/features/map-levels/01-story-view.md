# 01: The map opens on the story of one flow

## Story
As a reader of a system map, I want to open the map on the numbered story of one flow, laid out by the app, so that I know in what order things happen without reading every arrow.

Requires: none
UI: decided → `ui/boards/MapLevels.html`, state `historia`. Only what the criteria name is built here: the claim, the pieces, the numbered arrows and the list of steps.

## Acceptance criteria
- [ ] Given a system map whose source names one of its flows as the story and gives it a claim, when the reader opens the map, then the first thing shown is the story: the claim as the title, each piece of that flow drawn once with its name, one arrow per step with its number and its text, and the same steps listed in order beside the drawing.
- [ ] Given the two example stories kept with the tests (the evals flow, 8 steps; a session of 6 steps), when each is opened in a 1440 × 900 window, then no text covers another text or a piece, and opening it again, or building the map again from the same source, puts every piece and every arrow in the same place.
- [ ] Given a map with no story (a screen map, or a map of pieces built before this change), when it is opened, then it shows what it shows today; and from a story the reader reaches that same map of all pieces with one control named "Atlas", and comes back with "Story".

## Plan
- Start with a throwaway trial of the automatic layout on the two example stories. It is kept only if both come out with no overlap. If they do not after one more attempt, stop and report before building anything else: the rest of the backlog depends on this answer.
- The contract of the map folder is written once: a schema of the map (what exists today, plus the kind of the map and its story) and example maps, valid and invalid. The skill and the app each check those examples with their own code (ADR 0001). A map that says no kind is read as it is read today.
- Skill: the source of a map of pieces takes the story (which flow, and its claim), the build copies it to the map with the kind `system`, and the check refuses a story that names an unknown flow or has no claim.
- App: a story view that works out the place of every piece and arrow from the steps alone, with no stored positions, and reuses the label placement that already keeps labels off the cards. It is the opening view of a map with a story, with "Atlas" beside it. A step that names no origin puts its number on the piece.
- Check in a real browser, on a copy of the evals map with only the story added to its source.

## Out of scope
- Replaying the story step by step (#2), the colour for failing steps and their notes (#3), what travels and the code source of a step (#4), the limits on a story (#5), opening a piece from the story (#6), groups of steps by phase (#16).
- Session maps: the session example is a test example only. The live updater is not touched (#13).
- Any change to the atlas, to the page of a piece or to a screen map.
- The recipe of the skill (#14). The reference of the source gains the new fields and nothing else.
- Dragging or saving positions in the story view.
- Converting existing maps. The evals map is rebuilt at the end of the backlog, not here.

## Suggestions (your call)
- The viewer is one file of about 3,200 lines whose layout is only checked in a browser. Writing the story layout as a function with no page around it would let "the same data gives the same drawing" be tested without a browser.
- The browser checks live in a file that already fails the type check (48 errors, none from this work). New scenarios can be added there without fixing them; fixing them is a separate change.

## Decisions
- r2-which-flow: the source names the flow that is the story; it is not "the first one" (assumption: a map with several flows would otherwise change what it opens on when the list is reordered).
- r2-claim: the claim is a new field of the story, not the title of the flow (assumption: the flow title names the scenario, "One experiment"; the claim says what the map asserts).
- r2-step-text: a step shows the text it has today; splitting it into who, verb and what travels is #4 (assumption: keeps this story to the skeleton).
- r2-contract: the contract is a schema plus example maps that both sides test, with no validation library added (assumption: the app has no runtime dependency and the skill uses the standard library only).
- r2-old-maps: a map built before this change opens as today even if it has flows (by a source: backlog decision r1-a6).
- r2-phases: groups of steps by phase were in the approved preview and in no story; added to the backlog as #16 (assumption: taken from the preview, not invented).
- r2-evals-copy: the browser check uses a copy of the evals map, because that map lives in another repository and is not committed there (assumption).
