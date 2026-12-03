# 29: The pieces and the parts of the story can be dragged and one button puts everything back

## Story
As a reader of a system map, I want to drag the pieces on the canvas and press one button to put them back where they started, so that I arrange the drawing the way I think about it without losing the original layout.

Requires: #27
UI: decided → `ui/boards/CanvasLevels.html` (commit `81d8cea`): the pieces, and the whole part by the top strip of its square, are dragged in the story and in the atlas; arrows that go up arrive from below; the button "↺ Reset layout" sits on the canvas above the hint line, always visible, dimmed while nothing has moved.

## Acceptance criteria
- [ ] Given the story open, when the reader drags a box more than a few pixels, then the box follows the pointer (at any zoom), and its arrows, their tags and the dashed square of its part follow it while it moves; the page of the piece does not open at the end of the drag, a plain click still opens it, and the new position stays while the map stays open (also after leaving the story and coming back). Given the top strip of the dashed square of a part (where its name is), when the reader drags it, then every piece of that part moves together and the square follows; the strip is the handle, the rest of the square still pans the canvas.
- [ ] Given a box dragged anywhere (above, below, left or right of the box it is linked to, near or far), when its arrows are drawn again, then each arrow leaves and arrives on the faces that look at the other box: an arrow that goes up arrives at the bottom of its target, never at the top by looping over it (user, 3 Dec 2026: the arrowheads stayed above the box when zoomed in).
- [ ] Given the atlas, when the reader drags a card, then it behaves as it does today (squares of its part follow it, the position is saved with the layout), and the same button is on the canvas.
- [ ] Given the button "Reset layout" on the canvas (in the story and in the atlas), when nothing was moved in the view then it is dimmed and does nothing; when something was moved and the reader presses it, then every piece of that view goes back to the position of the automatic layout and the canvas fits the whole view.

## Plan
- App only. Story: a map of positions by piece for the drawing (kept in memory), read by the layout of story 27 after it computes the automatic positions; while a box is dragged, lanes, arrows and tags are drawn again from the positions and the boxes stay in the DOM (as the design board does). The drag uses the same threshold as the atlas (`DRAG_PX`).
- Atlas: it already drags and saves; add the visible button and show it dimmed when there are no custom positions; it calls the same reset as the menu item "Reset layout" (which stays).
- Tags that would cover a box after a drag slide along their arrow, as in story 27.

## Out of scope
- Saving the positions of the story drawing (they live while the map is open), undo of a single drag, snapping, aligning, multi-select.
- Changing the layout algorithm.

## Decisions
- r30-story-positions-in-memory: the positions of the story drawing are not saved to `layout.json` (assumption: the atlas layout is the saved one; the story drawing is computed from its steps; saving would need a second layout file).
- r30-one-click-reset: the visible button resets at once, with no "click again" step (user, 3 Dec 2026: "un botón para reiniciar a la posición inicial"; set aside: the two-step confirm of the menu item, which stays in the menu).
- r30-reset-fits: after a reset the canvas fits the whole view.
