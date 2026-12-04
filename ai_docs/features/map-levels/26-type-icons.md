# 26: Each type of piece has an icon

## Story
As a reader of a system map, I want each piece to carry an icon of its type, so that I tell a person, a service, a store, an outside system, a note and a rule apart without reading the tag.

Requires: #20
UI: decided → `ui/boards/CanvasLevels.html` (commit `81d8cea`; the icon at the left of the name in the box of the story and next to the tag in the card of the atlas).

## Acceptance criteria
- [ ] Given the atlas of a map of pieces, when a card is drawn, then it shows a small icon of its type (service, data store, external system, actor, note, rule), each type a different one, next to its tag; the icon is decorative (hidden from a screen reader) and the text of the tag stays as it is.
- [ ] Given the story open (story 27), when a box is drawn, then it shows the icon of the type of its piece at the left of its name and line, the same icons as the atlas, hidden from a screen reader; the name and the line are not covered and the box keeps its size.

## Plan
- App only. The table of piece types of the viewer (`PIECE_TYPES`) gets an icon for each type, drawn as a small inline SVG (no file, no font). One style for all icons: one stroke, the colour of the tag.
- One table of icons and one helper, in the viewer; the box of the story (story-reader.html, appended to the same page) uses the same helper. Cards of a map of screens do not change.
- A type with no icon (`diagram`, `screen`) shows no icon; an unknown or missing type falls back to the icon of a service, as the tag already falls back to "Service".

## Out of scope
- Icons in the list of steps of the story panel, on the page of a piece or in the arrows.
- Choosing the icon by the author.

## Decisions
- r27-inline-svg: inline SVG, not an image file (assumption: the app is one served page and needs no new route or file).
- r27-by-type: the icon follows the type and nothing else (assumption: the skill already requires a type for every piece).
- r27-story-boxes: the boxes of the story drawing carry the icon too (supervisor, `--yolo`; the user liked the new look with icons, 3 Dec 2026: "me gusta mucho con esta nueva forma"; story 27 handed the icons of the boxes to this story).
- r27-decorative-both: the icon is hidden from a screen reader in both places and the box of the story does not announce the type (assumption: the type is in the tag of the atlas and in the page of the piece).
- r27-no-icon-types: `diagram` and `screen` get no icon; unknown or missing types fall back to the service icon (supervisor, `--yolo`).
