# 17: A wide story fits beside its list

## Story
As a reader of a system map, I want a story with many pieces side by side to fit beside its list of steps, so that I see the whole flow without scrolling sideways.

Requires: #1
UI: none. The look of the story does not change; only where things are placed.

## Acceptance criteria
- [ ] Given a story with five pieces in one layer, when the reader opens it in a 1440 × 900 window, then every piece and every tag is inside the drawing column with no sideways scroll, no piece is cut, and no text covers another text or a piece.
- [ ] Given any of the example stories or that wide story, when it is opened, then the tag of each step touches the line of its own arrow.
- [ ] Given a story with more pieces in one layer than fit side by side at the smallest spacing, when it is opened, then the drawing scrolls sideways beside the list, as it does today, and the window can be resized: the drawing is laid out again for the new width, and the same width always gives the same drawing.

## Plan
- App only, in the story view: the layout takes the width the drawing column really has. The space between pieces shrinks from today's value down to a smallest one before the drawing is allowed to be wider than its column.
- A tag is placed only on its own arrow. When no free spot is left on the line, the layout gives that arrow more room (more height between the two layers) and tries again; it never moves the tag away from its arrow.
- The layout stays a function of the steps and the width alone: nothing stored, nothing random.
- The drawing is laid out again when the window changes size, keeping the replay step.
- Start with a throwaway trial on the two examples and the five-wide story. If, after one more attempt, they do not come out clean with every tag on its arrow, stop and report before going on.

## Out of scope
- Scaling the drawing down (zoom), or breaking a layer into two rows.
- Reordering the pieces of a layer to reduce crossing arrows.
- Heights under 900 px and the list being taller than the window.
- A mobile or narrow layout under 1280 px wide.
- The atlas, the skill and the map folder.

## Suggestions (your call)
- The layout lives inside the story view and is only checked in a browser. This is the third story that changes it; as a function with no page around it, "the same steps and width give the same drawing" could be tested without a browser. The text sizes it needs are the only part that must come from the browser.

## Decisions
- r6-shrink-then-scroll: the space between pieces shrinks to a smallest value, and only past that the drawing scrolls sideways (assumption: found by review finding FE2; set aside: scaling the whole drawing, which makes text smaller).
- r6-tag-on-arrow: a tag is never placed away from its own arrow; the layout makes room instead (assumption: seen in story 4, where the tag of step 8 ended beside another piece; a tag that cannot be matched to its arrow is worse than a taller drawing).
- r6-resize: the drawing is laid out again when the window changes size (assumption: otherwise "fits its column" is true only at the size the map was opened in).
- r6-five: the wide example has five pieces in one layer (assumption: at 1440 wide the column is about 970 px and a piece is 150 px, so five is the most that can fit with room for tags; six or more is the case that scrolls).
