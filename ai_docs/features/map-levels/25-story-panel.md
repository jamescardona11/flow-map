# 25: The story panel folds away and the canvas follows the step

## Story
As a reader of a system map, I want to fold the panel of the story and have the canvas move to the step I am on, so that I see the whole map or the step without moving anything by hand.

Requires: #24
UI: decided → `ui/boards/MapLevels.html`, state `historia`, the "Reproducir" panel at the right; the fold and the centring are added by the reader's feedback.

## Acceptance criteria
- [ ] Given the story mode, when the reader presses the fold button of the panel or the key `P`, then the panel hides and the whole canvas is free, and pressing again shows it; the choice is kept while the map stays open.
- [ ] Given the story mode, when the reader goes to a step (Next, Back, a chip, a click on a line), then the canvas pans and zooms so that the arrow of the step and its two pieces are in view at a size where the number tag of the step is at least 16 px wide on the screen (it never zooms in past 100%); and when the reader presses Show all, the whole story is in view.
- [ ] Given the lines of the list, when a map has two or more parts (story 22), then each line names the part of the system of its piece; a map with a single part prints no part name.

## Plan
- App only, in the story reader and the viewer. The centring uses the pan and zoom of the atlas (`animateTo`, `fit`); it runs when the step changes, never on a hover. Since story 24 the panel is a column fixed to the window with one scroll, so the cut list of the earlier view is gone by construction.
- Found after story 24 on the EMR map: fitted to the whole map (31%) the numbers are 10 px wide. The zoom of a step is chosen so that the number is readable, not only so that the pieces fit.
- The part of a piece is the name of its flow (`screens[].flow` to its title); a map with a single part shows no part name on the lines.

## Out of scope
- Resizing the panel, moving it, a floating panel.
- Changing what the lines show besides the name of the part.
- The squares (story 23), the icons (story 26).

## Decisions
- r26-fold-key: the key to fold is `P` and the fold survives while the map stays open, not after a reload (assumption: the other view choices of the viewer are not kept across a reload either).
- r26-centre-on-step: the canvas moves when the step changes, not on a hover. SUPERSEDED in part by criterion 2: it no longer keeps the zoom; every step change pans and zooms to the step, as large as fits and at most 100% (a reader who zoomed by hand loses that zoom on the next step).
- r26-one-scroll: done by story 24 (the drawing is the canvas, the panel has the only scroll); no criterion left here (user, 3 Dec 2026, on the cut list at 823 × 1190).
- r26-readable-number: the zoom of a step makes its number at least 16 px wide, up to 100% zoom (assumption: the board draws it at about 22 px; found on the EMR map where it was 10 px).
- r26-single-part-no-name: a map with a single part prints no part name on the lines (consistent with r24-one-part-none).
- r26-in-view-wins: when the arrow of a step and its two pieces cannot be in view at a zoom that makes the number 16 px wide, the pieces and the arrow win and the number is smaller (supervisor, 3 Dec 2026; the 16 px holds on every step of the example maps, and on the EMR map split in four parts it is 13 px at the step whose two pieces are in the far parts).
- r26-two-parts-static: "two or more parts" is `DATA.flows.length >= 2`, the parts the map has, not the ones drawn at the moment (supervisor, 3 Dec 2026; the line does not change when a flow is hidden).
- r26-show-all-fits-the-map: Show all fits the whole map, which holds the whole story (supervisor, 3 Dec 2026). Folding or showing the panel puts the current step, or the whole map, in view again.
