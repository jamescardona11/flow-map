# 23: Each part of the system is a square around its pieces

## Story
As a reader of a system map, I want each part of the system drawn as a square around its pieces, so that I see at a glance which piece belongs to which part.

Requires: #22
UI: decided → `ui/boards/MapLevels.html`, state `historia` (the dashed zones "Backoffice", "Encolar", "Corrida"); here the zones are drawn on the atlas.

## Acceptance criteria
- [ ] Given the atlas of a map of pieces whose pieces are in two or more parts, when it is open, then each part is a framed square (a dashed border and a light fill of the colour of the part) with the name of the part as its heading, that holds every piece of the part and no piece of another part, and two squares do not overlap.
- [ ] Given a map of pieces with a single part, a map of screens, or a session map, when the atlas is open, then no square is drawn, as today; and given a piece moved by the reader, when it is dropped, then the square of its part grows or shrinks to hold its pieces again.

## Plan
- App only. The viewer already draws the name of each flow above its pieces (`zoneBox`, `placeZones`). Draw a box behind the pieces of the flow from their positions, with some padding, and keep the existing heading as the heading of the box.
- If the automatic layout of the atlas interleaves two parts so that their boxes overlap, the layout puts each part in its own band; the criterion is the drawing, not how it is reached.
- The squares are below the cards and arrows and take no click of their own.

## Out of scope
- Nested squares, a square for the inside of a piece (`opens`), colours chosen by the author.
- The story mode (story 24) and the icons of the cards (story 26).
- Changing the data (story 22).

## Decisions
- r24-one-part-none: a map with one part draws no square (assumption: a square around everything says nothing and costs a line of border on every existing map).
- r24-follow-pieces: the square is computed from the positions of its cards, so a piece the reader moves keeps it right (assumption: positions are saved by the reader).
- r24-no-click: a square takes no click or drag (assumption: a drag of the background must keep moving the map).
