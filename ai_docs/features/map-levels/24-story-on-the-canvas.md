# 24: The story is a mode of the canvas of the atlas

## Story
As a reader of a system map, I want the story to play on the same canvas as the atlas, so that I keep the pan, the zoom and every tool of the map while I follow one flow.

Requires: #23
UI: decided → `ui/boards/MapLevels.html`, state `historia`; the board draws the flow on the pieces with numbered arrows, the rest of the map is not shown. Here the rest stays on the canvas, faded.

## Acceptance criteria
- [ ] Given a map of pieces that has a story, when the reader opens it (it opens on the story) or presses Story, then the canvas is the one of the atlas, with the same pieces in the same places, pan and zoom, and the header with its tools (search, Explain, Tour, Cards, Critical, Glossary, Changes, zoom); the pieces and arrows that no step uses are faded, and each arrow of a step carries the number of the step (red when the step fails), with both numbers on one tag when two steps use the same arrow.
- [ ] Given the story mode, when the reader presses Atlas or Story again, then the fade and the numbers go and the atlas is as it was (the pieces are not redrawn or moved), and the replay (Next, Back, Show all, a chip of a phase, a line of the list) still shows the story up to a step, and the keys the story had keep working.

## Plan
- App only. The atlas already fades what a tour does not use (`body.touring`) and marks the arrow and the piece of the step. The story is the walkthrough named by `story.flow` played in that way, with every step shown at first ("All N steps") and the replay moving the point.
- The drawing of its own that the story has (`story-reader.html`: layers, its own pieces, its own arrows) goes away. The steps list, the claim and the controls stay as a panel above the canvas (a fixed panel at the right, as today); making it foldable is story 25.
- Existing scenarios of the viewer-check that look at the old drawing are updated in the tests phase to look at the canvas; the replay, failing-steps, travels, phases, session and keyboard scenarios keep their meaning.

## Out of scope
- Folding the panel and centring the canvas on a step (story 25).
- The squares (story 23) and the icons (story 26).
- Changing the data or the check of a story.
- Maps of screens (their route is `journey`).

## Decisions
- r25-one-canvas: the story has no drawing of its own; it is a mode of the atlas canvas (user, in the conversation of 3 Dec 2026: "mantener dos partes no tiene sentido, deberia ser solo un infinite canvas y reusarlo"; set aside: a second canvas for the story).
- r25-steps-match-arrows: a step with a `from` is shown on the arrow of the map that goes from that piece to the piece of the step (checked on the EMR and evals maps: every step has such an arrow); a step with no matching arrow gets its number on its piece (assumption: a story written by hand may not match).
- r25-two-steps-one-tag: two steps on one arrow share a tag with both numbers (supervisor, `--yolo`; found on the evals map, where steps 3 and 11 stacked their tags).
- r25-header-kept: the header tools stay visible in the story mode (resolves the open review item SP2).
- r25-one-mode: starting Tour or Cards (header buttons or the keys `t` and `s`) while the story is on leaves the story first (supervisor, `--yolo`, answering the executor; set aside: blocking those keys in the story).
- r25-keys-work: `/`, `0`, `+`, `-`, `f` and `e` work in the story mode; the old blocker of keys is deleted, not narrowed (supervisor, `--yolo`; the executor found nothing left worth blocking).
- r25-hidden-flow: a piece in a flow that starts hidden is not revealed by the story: its step stays in the list and no number is drawn (supervisor, `--yolo`; recorded as a risk, no test).
- r25-story-fade-wins: the hover and focus fade is off while the story is on (supervisor, `--yolo`).
- r25-scenarios: four scenarios of the old drawing were deleted because what they proved no longer exists (own layout, fit beside the list, layout on resize, inert atlas); the keyboard opening of a piece by Enter on an atlas node has no scenario (reported as a risk).
