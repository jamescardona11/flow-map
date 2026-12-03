# 16: The steps of a story grouped by phase

## Story
As a reader of a system map, I want the steps of a story grouped by phase, so that I see the stages of the flow before its steps.

Requires: #1
UI: decided in part → `ui/boards/MapLevels.html`, state `historia`: the board draws a dashed frame with the name of the phase around its pieces. Here the phases go in the list of steps and in a strip above it; no frame is drawn (see Decisions).

## Acceptance criteria
- [ ] Given the story of a map whose steps carry a `phase` (a short text), when the author runs the check, then a phase that is not a non-empty text, a story whose first step has no phase while a later step has one, and a phase name that comes back after another phase began are each refused with a message that names the walkthrough, the step and the problem; a step with no phase continues the phase before it.
- [ ] Given a story whose steps have phases, when it is opened, then the list of steps shows a heading with the name of each phase before its first step, and a strip of one chip for each phase sits above the list; a click on a chip shows the replay up to the first step of that phase.
- [ ] Given a story whose steps have no phases, when it is opened, then it looks as it does today: no heading and no strip.

## Plan
- Skill: a step of the walkthrough may have `phase`. The rules join those of #5 in the check. The build copies the field to the map as it does `travels`; the reference of the source gains it.
- App: the story view builds the phases from the steps in the order they come (a phase runs from its first step to the step before the next phase). The headings go inside the existing list; the strip sits above it and reuses the replay function the list lines already use. Keys, replay and the drawing do not change.
- A phase is a name only: no colour, no summary, no nesting.

## Out of scope
- Frames around the pieces of a phase in the drawing; colouring a phase.
- Phases outside the story (other walkthroughs, the atlas, a session map's updater instructions).
- Folding or hiding a phase.

## Suggestions (your call)
- If the headings are plain `li` rows of the list with a data attribute, the existing numbering of steps is untouched.

## Decisions
- r18-no-frames: no frame in the drawing (supervisor, `--yolo`; a piece can appear in steps of two phases, so a frame around "its" phase would overlap another; set aside: the board's dashed frames).
- r18-phase-on-step: the phase is a field of each step, not a separate list (supervisor, `--yolo`; the simplest data: nothing to keep in step with the steps; set aside: `phases: [{name, from, to}]`).
- r18-continues: a step with no phase continues the phase before it, and the first step must have one if any step has (assumption: avoids a headless stretch).
- r18-no-repeat: a phase name that returns after another phase is refused (assumption: phases are stages in order; a returning name is almost surely a typo).
- r18-chip-replay: a chip replays up to the first step of its phase, as a click on that step's line does (assumption: one way to go to a step).
- r18-optional: phases are optional (assumption: older stories keep their look).
