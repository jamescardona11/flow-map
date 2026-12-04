# 28: The page of a piece is a panel the reader can resize

## Story
As a reader of a system map, I want to resize the panel with the page of a piece, so that it does not hide the map while I read it.

Requires: #6
UI: none new; the panel keeps its look, it gets a handle on its left edge.

## Acceptance criteria
- [ ] Given the page of a piece open as a panel at the right, when the reader drags its left edge (or uses the arrow keys on the handle, which is focusable and has a label), then the panel changes its width between 360 px and 80% of the window, the canvas keeps the room that is left, and the width is kept for the next piece and while the map stays open.
- [ ] Given a piece that is selected, when its page opens or the panel is resized, then the piece stays in view in the part of the canvas the panel leaves free (the canvas pans only when the piece would be under the panel); and when the page is closed with Close or Escape, the panel leaves and the canvas gets all its room again.

## Plan
- App only. `#reader` is fixed at the right with `width:min(780px, 64vw)` (pieces-reader.html). Add a handle on its left edge, a CSS variable for the width and the same reading of that variable in `visibleW()` as story 25 uses for the story panel.
- Below 900 px of window the panel stays as it is today (the whole width), with the Close button reachable.

## Out of scope
- Moving the panel to another side, a floating panel, remembering the width across a reload.
- The content of the page of a piece.
- A page that shows blank in the iframe: reported by the reader once in a narrow zoomed browser, not reproduced (at 1440 and at 1552 px wide the page loaded with its content).

## Decisions
- r29-width-kept-in-session: the width is kept while the map stays open, not across a reload (assumption: as r26-fold-key).
- r29-min-max: 360 px to 80% of the window (assumption: below 360 the sequence drawing does not fit, above 80% the canvas is gone).
- r29-keyboard-handle: the handle takes the arrow keys, 24 px a step (assumption: a drag-only control cannot be used from the keyboard).
- r29-narrow-whole-window: below 900 px of window the panel takes the whole window, with no handle and Close reachable, as the design board does (`left:0; width:auto`); the width kept for wider windows is not changed by it (supervisor, `--yolo`, 3 Dec 2026). The room the board counts as free (`visibleW`) falls back to the whole canvas when the panel leaves none.
- r29-story-stays-in-view: the selected piece stays in the free part of the canvas also while the story is drawn: the box in `#storyDrawing` takes the place of the atlas card (supervisor, `--yolo`, 3 Dec 2026).
