# 02: Replay the story one step at a time

## Story
As a reader of a system map, I want to replay the story one step at a time, so that I can follow it at my own pace.

Requires: #1
UI: decided → `ui/boards/MapLevels.html`, state `historia`, the "Reproducir" block. Only the replay controls and the dimming are built here.

## Acceptance criteria
- [ ] Given a story is open and shows all its steps, when the reader presses "Next" (or the right arrow key), then the replay starts at step 1: the arrow, the number and the pieces of that step and its line in the list are marked as current, the steps after it are dimmed in the drawing and in the list, and a counter reads "Step 1 of N". Each further "Next" moves one step forward, and "Back" (or the left arrow key) one step back.
- [ ] Given the replay is on a step, when the reader presses "Show all" (or Escape), then the story shows every step as it did when it opened and the counter reads "All N steps"; "Back" cannot be pressed at step 1 and "Next" cannot be pressed at the last step.
- [ ] Given a story is open, when the reader clicks a step in the list, then the replay goes to that step.

## Plan
- App only: the replay is a state of the story view (no step, or step k). Nothing is stored and nothing in the map folder changes.
- The drawing is not laid out again during a replay: pieces and arrows keep their place, only their look changes, so the reader's eye does not jump.
- The steps before the current one stay at full strength, the current one is marked, the later ones are dimmed. A piece is dimmed only while no step up to the current one names it.
- The keys act only while the story view is the one shown; in the atlas they keep doing what they do today.
- Check in a real browser on the two example stories.

## Out of scope
- Playing by itself on a timer, and any animation of something travelling along an arrow.
- The colour for failing steps and their notes (#3), what travels and the code source (#4), opening a piece (#6), phases (#16).
- Any change to the walkthrough of the atlas (the existing "tour"), to the skill or to the map folder.
- Remembering the step between visits or putting it in the address.

## Suggestions (your call)
- The atlas already has a step-by-step walkthrough with its own Back and Next. Once the story replay exists the two overlap for a map with a story; removing the old one from such maps is a decision for after #6.

## Decisions
- r3-keep-past: past steps stay at full strength and only later ones are dimmed (assumption: the reader sees what has happened so far; set aside: showing the current step alone).
- r3-no-relayout: the drawing does not move during a replay (assumption: follows the backlog rule "the same data gives the same drawing").
- r3-no-autoplay: no timer (assumption: the story says "at my own pace").
- r3-labels: controls are "Back", "Next" and "Show all", in English like the rest of the app (by a source: AGENTS.md).
