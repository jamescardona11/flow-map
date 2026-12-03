# 25: The story panel folds away and the canvas follows the step

## Story
As a reader of a system map, I want to fold the panel of the story and have the canvas move to the step I am on, so that I see the whole map or the step without moving anything by hand.

Requires: #24
UI: decided → `ui/boards/MapLevels.html`, state `historia`, the "Reproducir" panel at the right; the fold and the centring are added by the reader's feedback.

## Acceptance criteria
- [ ] Given the story mode, when the reader presses the fold button of the panel or the key `P`, then the panel hides and the whole canvas is free, and pressing again shows it; the choice is kept while the map stays open.
- [ ] Given the story mode, when the reader goes to a step (Next, Back, a chip, a click on a line), then the canvas pans so that the arrow of the step and its two pieces are in view, without changing the zoom unless they do not fit, in which case it zooms out only as much as needed.
- [ ] Given the panel, then it is as tall as the window and its list is the only thing that scrolls (the last step is reachable and no empty space is left under it, at 823 × 1190 and at 1440 × 900), and each line of the list names the part of the system (story 22) of its piece.

## Plan
- App only, in the story reader and the viewer. The centring uses the pan and zoom of the atlas; it runs when the step changes, never on a hover. The panel is a column fixed to the window with one scroll inside it.
- The part of a piece is the name of its flow (`screens[].flow` to its title); a map with a single part shows no part name on the lines.

## Out of scope
- Resizing the panel, moving it, a floating panel.
- Changing what the lines show besides the name of the part.
- The squares (story 23), the icons (story 26).

## Decisions
- r26-fold-key: the key to fold is `P` and the fold survives while the map stays open, not after a reload (assumption: the other view choices of the viewer are not kept across a reload either).
- r26-centre-on-step: the canvas moves when the step changes, not on a hover, and keeps the zoom when the step fits (assumption: a reader who zoomed in keeps their zoom).
- r26-one-scroll: one scroll in the panel and none for the drawing, because the drawing is the canvas now (user, 3 Dec 2026, on the cut list at 823 × 1190).
- r26-single-part-no-name: a map with a single part prints no part name on the lines (consistent with r24-one-part-none).
