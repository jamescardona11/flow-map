# 27: The story is drawn on the canvas as the clean diagram it was, in lanes by part of the system

## Story
As a reader of a system map, I want the story drawn as a clean diagram (a box for each piece, curved arrows with the number and the title of the step) on the infinite canvas, with each part of the system as a lane, so that I follow one flow, see which part each piece belongs to, and still pan and zoom like in the atlas.

Requires: #24, #25
UI: decided → `ui/boards/MapLevels.html` state `historia` and the earlier story view of the app (the drawing the reader liked: compact boxes, curved arrows, a tag on each arrow with the number, the title and what travels, red for a failing step); the lanes are the dashed zones of the board.

## Acceptance criteria
- [ ] Given a map of pieces with a story, when the story is open, then the canvas shows only the drawing of the story: one compact box for each piece a step names, one curved arrow for each step from its `from` to its `piece`, and on each arrow a tag with the number of the step, its title and what travels (the tag red when the step fails); the pieces, arrows and squares of the atlas are not shown (hidden, not faded); the dotted canvas, pan, zoom, Fit and the header tools work on the drawing.
- [ ] Given a story whose pieces are in two or more parts (story 22), when it is drawn, then each part is a lane: its boxes are inside one dashed square with the name of the part as its heading, and the rows are the layers of the flow (a piece sits one row below the piece that first calls it); given a map with one part, the drawing has no lane and is laid out by layers as the earlier view did; in both cases no two boxes overlap and no tag covers a box.
- [ ] Given the drawing, when the reader goes through the replay (Next, Back, a chip, a line, Show all), then the step is marked (blue, red when it fails) and the later steps dim, the canvas follows the step as in story 25 using the boxes of the drawing, a click on a box opens the page of its piece, and pressing Atlas brings the atlas back exactly as it was.

## Plan
- App only. The earlier drawing is in git: `git show b1d5c42^:src/viewer/story-reader.html` has its layout (`placePieces`, `lay`, `draw`, arrows, tags, label spots) and `b1d5c42^:tools/viewer-check.ts` has the scenarios that judged it (`storyLayoutIsClean`, `storyDrawingStaysBesideItsSteps`, `storyIsLaidOutAgainWhenTheWindowChanges`). Port it to draw into the canvas in world coordinates (a layer inside `#canvas`, so the canvas transform gives pan and zoom) instead of a fixed overlay.
- Lanes: x by part (in the order the parts first appear in the steps), y by layer (the first piece in row 0, each new piece one row below its caller; pieces of one lane and row sit side by side), a tag that would cover a box or another tag slides along its arrow until it is free, a dashed square per lane drawn from the boxes with the same padding as the squares of story 23.
- Hide the atlas while the story is open with one CSS rule (nodes, arrows, labels, squares, zones); delete the marking of atlas nodes and the numbers on atlas arrows that story 24 added (`.snum`, `story-used`, `story-later`), because nothing draws on those elements any more. Keep what story 24 and 25 added that is not that: the header kept, one mode at a time, the panel with its fold, the part name on the lines, the centring (re-pointed to the boxes of the drawing), `visibleW`.
- `fit()` and the bounds read the drawing while the story is open.
- The scenarios of the atlas marks (`storyIsTheCanvasOfTheAtlas`, `leavingTheStoryTakesTheFadeAway`) change to judge the drawing; the layout scenarios of the earlier view come back adapted to the canvas.

## Out of scope
- Icons in the boxes (story 26), the page of a piece (story 28), changing the data or the check of a story.
- Dragging the boxes of the drawing; saving their positions.

## Decisions
- r28-own-drawing: "one canvas" means one surface (the dotted canvas, pan, zoom, Fit and the tools of the map), not the cards of the atlas; the story keeps the drawing of its own (user, 3 Dec 2026: "esta forma me gustaba las líneas y conexiones y cómo se presenta, lo único es que debería estar SOBRE el canvas"; this corrects the reading of r25-one-canvas, set aside: fading the cards of the atlas, which showed dense cards and unreadable faded context).
- r28-lanes-by-part: a lane for each part, in the order of first appearance, rows by layer as in the design board `CanvasLevels` (design commit `ebc916a`; the board also has a legend of the parts that dims the others: not in this story) (supervisor, `--yolo`; answers "cómo sabemos qué parte es de qué parte del sistema"; set aside: bounding squares around boxes laid out by layers, which can swallow a box of another part).
- r28-one-part-layers: a map with one part keeps the layered layout of the earlier view (assumption: a lane around everything says nothing, as in r24-one-part-none).
- r28-hide-not-fade: the atlas is hidden while the story is open (supervisor, `--yolo`; the context of the whole map is one click away on Atlas).
- r28-no-drag: the boxes cannot be dragged (assumption: the layout is computed from the steps and is not saved).
- r28-lane-rule: a lane for each part only when the pieces of the story are in two or more parts; a story whose pieces are all in one part is drawn with no lane even if the map has several (supervisor, `--yolo`; follows the wording of criterion 2, not `DATA.flows.length`).
- r28-atlas-refit: pressing Atlas fits the atlas back into view, because the drawing and the atlas share one camera and the drawing can sit far from the atlas (supervisor, `--yolo`; set aside: saving the camera of the atlas).
- r28-visibility-hidden: the atlas is hidden with `visibility:hidden`, not `display:none`, so the code that measures its nodes keeps working (supervisor, `--yolo`).
- r28-no-relayout-on-resize: the layout is in world coordinates and is not computed again when the window changes; the scenario of the earlier view for that does not come back (supervisor, `--yolo`).
- r28-smil-animation: the animations of the current step (flowing dash, travelling dot, halo) are SVG animation (SMIL), not CSS, because the replay scenarios wait for `document.getAnimations()` to finish and an infinite CSS animation never does; they are off with the viewer's reduced-motion setting (executor, accepted by the supervisor).
- r28-room: boxes 230x80, lanes 400 apart, rows 180 apart, tags up to 330 px (user, 3 Dec 2026: "muy compacto y estrecho"; board commit `e654110`).
- Risk seen, no test: a piece with several outgoing arrows to the same row (the session map, 5 arrows between two rows) stacks its tags and the arrows cross; fitted to the whole map the drawing is about 50%, so the text is small until a step is chosen.
