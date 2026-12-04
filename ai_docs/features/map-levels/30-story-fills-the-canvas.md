# 30: A story with one part fills the canvas instead of a narrow column

## Story
As a reader of a system map, I want the whole story to be drawn with the shape of my canvas, so that when I see every step at once the boxes and the tags are big enough to read.

Requires: #27
UI: none new; the boxes, the arrows and the tags keep the look of `ui/boards/CanvasLevels.html`. Only where the layers go changes.

## Acceptance criteria
- [ ] Given a story whose pieces are all in one part (no lanes) and that has more layers than fit in the height of the canvas at a readable size, when it is drawn and fitted to the canvas, then the layers are split into columns that follow one another from left to right (each column read top to bottom, the flow continuing at the top of the next one), so that the drawing is wider and shorter than one column; on the evals story of 17 pieces and 11 steps at 1440 x 900 with the story panel open, the zoom of the fit is at least 60% (it was 46%).
- [ ] Given that layout, when it is drawn, then no two boxes overlap, no tag covers a box, every arrow still leaves and arrives on the faces that look at the other box (story 29), and a story that fits in one column (few layers) is drawn as before; a story with lanes (two or more parts) is drawn as before.

## Plan
- App only, `src/viewer/story-reader.html`: after the layers are known, choose the number of columns that makes the drawing closest to the shape of the canvas (the area the panel leaves free), then give each layer its row in its column; the gap between columns leaves room for the arrows that go from the bottom of one column to the top of the next.
- The layout is computed once when the story is opened (as now); it is not computed again when the window changes (r28-no-relayout-on-resize).

## Out of scope
- Maps with lanes, the position of the tags beyond not covering a box, the piece page, the zoom of a step.

## Decisions
- r31-columns-by-canvas: the number of columns follows the shape of the canvas at the time the story is opened (assumption: the reader sees the story at that size; the earlier decision r28-no-relayout-on-resize stays, so a window resized later keeps the layout).
- r31-fewest-columns: the story uses the fewest columns whose fit zoom reaches 60% at the size of the canvas known when it is opened (the window minus the 340 px of the panel, which is still hidden then, so its width is a constant and not `offsetWidth`); if no number of columns reaches 60%, it uses the number that gives the highest zoom (supervisor, `--yolo`). So the evals story of six layers (about 70% in one column) stays in one column. The columns are consecutive layers, `COLUMN_GAP` 120 px apart; an arrow that goes from the end of a column to the top of the next may cross other boxes (accepted for now, the check asks for faces and no overlap).
- r31-60-percent: the fit zoom of the evals story must be at least 60% (supervisor, `--yolo`; the user, 3 Dec 2026, on the 46% drawing: "se ve muy apiñado").
