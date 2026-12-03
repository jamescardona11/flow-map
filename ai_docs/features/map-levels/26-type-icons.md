# 26: Each type of piece has an icon

## Story
As a reader of a system map, I want each piece to carry an icon of its type, so that I tell a person, a service, a store, an outside system, a note and a rule apart without reading the tag.

Requires: #20
UI: decided → `ui/boards/MapLevels.html`, state `historia` (a person, a laptop, a database and a chart drawn in the flow); here the icon is on the card of the atlas.

## Acceptance criteria
- [ ] Given the atlas of a map of pieces, when a card is drawn, then it shows a small icon of its type (service, data store, external system, actor, note, rule), each type a different one, next to its tag; the icon is decorative (hidden from a screen reader) and the text of the tag stays as it is.

## Plan
- App only. The table of piece types of the viewer (`PIECE_TYPES`) gets an icon for each type, drawn as a small inline SVG (no file, no font). One style for all icons: one stroke, the colour of the tag.
- Cards of a map of screens do not change.

## Out of scope
- Icons in the story panel, on the page of a piece or in the arrows.
- Choosing the icon by the author.

## Decisions
- r27-inline-svg: inline SVG, not an image file (assumption: the app is one served page and needs no new route or file).
- r27-by-type: the icon follows the type and nothing else (assumption: the skill already requires a type for every piece).
