# How a map of pieces is read: icons, distance and the tour

A map of pieces is read at three depths: the whole map from far away, one piece close up, and one flow told step by step. This page says what each depth shows and why. The code is in `src/viewer/piece-face.html` (what the views share: icons, types, the look), `src/viewer/viewer.html` (atlas, tour), `src/viewer/story-reader.html` (story) and `skill/scripts/pieces.py` (the `icon` field). The model is Domain Storytelling (https://domainstorytelling.org): pictures first, words only where they carry the story.

## Far away: an icon and a name

Below `FAR_Z` (60 % zoom) the canvas has the class `far`:

- A piece is a small box with its icon and its name inside (the node itself, `canvas.far`), larger as the map shrinks (`--k`, set by `applyView`, at most `FAR_K`); the name is cut at two lines. With the look **Icons** (`canvas.bare`) there is no box: only the icon, and its name in a caption with a halo so the arrows do not strike through it.
- Its line, badges and buttons are hidden. They come back when the piece is **pointed at** (hover) and when the map is brought close; a click opens its page as always.
- The words on the arrows are hidden too (`visibility`, not `display`, so the layout can still be measured) except those of the piece that is pointed at or focused.
- The arrows end on what is seen of the piece (`edgesFar`, `farBox` in `drawEdge`): the small box, or only the icon with Icons. They are measured from the page, not from the layout of the card, so they do not cross the caption of their own piece. They are drawn again when the map crosses `FAR_Z`, when the look takes the boxes away or brings them back (Icons), and, once far, when the icon has changed its size and the gesture ends. While the story is open the atlas behind it is not drawn again. A return arrow goes round above the icons. Both ends are pieces: `PIECES` is true only when every screen of the map is a piece, so an arrow never ends on a capture.
- Maps of screens are not touched: only `.piece` cards change.

## One look for every view

The reader chooses how a piece looks with the control at the bottom left of the canvas, **Auto · Icons · Boxes**. The choice is one for the atlas and the story and is kept in the browser (`flowmap-face`).

| Choice | Atlas | Story |
| --- | --- | --- |
| Auto | small boxes (icon and name) below `FAR_Z` (60 %), full cards above | icons |
| Icons | only icon and name, no box, at every zoom | icons |
| Boxes | boxes at every zoom | boxes: the card of the story as it was before it drew icons (230 x 80, the icon beside the name and the first line) |

Changing it in the story works the places out again for the size of the other look (`STORY_GRID`); what the reader dragged is not kept, because it was placed for the other size.

## Why there are two drawings

The atlas and the story are two layout engines on purpose. The atlas places every piece by its part and draws every arrow; the story places the pieces of one flow by layers, in the order of its steps, and numbers the arrows. Story 24 of `map-levels` (3 Dec 2026) asked for the story to be a mode of the atlas canvas with no drawing of its own; the story kept its own drawing (`#storyDrawing`) and that was not undone. Making it a filter over the atlas is still open. What they do share lives in `piece-face.html`, loaded before the viewer's script by `map-page.ts`: the icons and their types, the look the reader chose, and the content and the measures of the box of a piece in the story. `test/icons-contract.test.ts` keeps the list of icons the skill accepts equal to the list the page draws.

## Parts side by side

`layout()` stacks the parts of a small map. A map of pieces with three parts or more tries one to three lanes and keeps the one that lets Fit show it largest in the canvas (`pack`, `fitOf`); a difference under 2 % keeps the simpler one. A map of more than `BIG_MAP` screens always uses `LANES`.

## Icons

- The drawings are Material Symbols (Outlined), Apache License 2.0, https://github.com/google/material-design-icons, kept as paths in `ICON_PATHS` and drawn filled in the colour of the text.
- Each type has a default (`TYPE_ICONS`): service `computer`, database `database`, external `cloud`, actor `person`, note `sticky_note_2`, rule `balance`. A diagram and a real screen have none.
- A piece may name its own with `icon` in `pieces.json` (see `skill/references/pieces.md`). The skill refuses a name that is not in its `ICONS`; the app leaves out a name it does not know. The list is part of the contract of [ADR 0001](adr/0001-app-and-skill-are-separate.md): adding an icon is made in both places.
- The recipe (`skill/references/understand.md`) tells the author when to choose one: only when the piece is something a type does not say (a guard, a timer, a router, an agent).

## The story: pieces and arrows

- A piece is its icon (in the colour of its part) and its name under it, 150 x 100, no box. The line is the tooltip. The measures (`BOX_W`, `ROW`, `COLUMN_GAP`) were chosen so the tags of the arrows keep apart; the scenario `storyInColumnsKeepsBoxesTagsAndArrowsClean` is what fails when they are too tight.
- A tag on an arrow is the number and a few words (two lines at most). **What travels** is not part of the tag's size: it opens under the tag of the step that is replayed, or of the one that is pointed at.

## The tour

- The camera frames the piece of the step and the one it comes from (and the screen it names) as large as fits above the card, at most 100 %.
- The pieces of the steps already told stay lit as a trail (`.tdone`, with their arrows); the piece of the step is at full strength; the rest keep only icon and name. Only the label of the arrow of the step is drawn.
- A step of a map of pieces shows its route (the piece it comes from and the one it reaches, each with its icon), what it `travels`, the red band of a failure with how sure it is, and its place in the code; a dot goes along its arrow on the canvas (`tourRoute`, `tourPaint`). The same fields feed the card of the story.
- The sequence and the states drawn on the page of a piece can be played (see `skill/references/pieces.md`).
- The card has one dot for each step (a bar from 25 steps), the told ones filled, the one shown larger; a click on a dot goes to that step. The note is cut to two lines.

The study cards (`#study`) share the panel (`.deck`) and `body.touring` with the tour: with the answer out the board dims, the other pieces lose their line and badges, the arrow labels hide and the piece is framed with `centerAbove`. Only the two-line cut of the note belongs to the tour; the answer of a card is shown whole.

## What is not done

- An arrow still crosses the name of a piece that stands between its two ends (the routing is a plain curve), and a return arrow can cross a part title.
- The change at `FAR_Z` is a jump, not a fade.
- The two drawings are still two layout engines (see above).
- The icon is one for each type unless the author names one; only `deepagents-foundation` and the evals map of monobloco name icons so far.
