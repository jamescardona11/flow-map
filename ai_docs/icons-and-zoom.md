# How a map of pieces is read: icons, distance and the tour

A map of pieces is read at three depths: the whole map from far away, one piece close up, and one flow told step by step. This page says what each depth shows and why. The code is in `src/viewer/viewer.html` (atlas, tour), `src/viewer/story-reader.html` (story) and `skill/scripts/pieces.py` (the `icon` field). The model is Domain Storytelling (https://domainstorytelling.org): pictures first, words only where they carry the story.

## Far away: an icon and a name

Below `FAR_Z` (60 % zoom) the canvas has the class `far`:

- A piece has no box. It is the icon of its type or its own icon, larger as the map shrinks (`--k`, set by `applyView`, at most `FAR_K`), and its name in a small caption with a halo so the arrows do not strike through it.
- Its line, badges and buttons are hidden. They come back when the piece is **pointed at** (hover) and when the map is brought close; a click opens its page as always.
- The words on the arrows are hidden too (`visibility`, not `display`, so the layout can still be measured) except those of the piece that is pointed at or focused.
- The arrows run from icon to icon (`edgesFar`, `edgesIcon` in `drawEdges`), not from box to box, so they do not cross the caption of their own piece. They are drawn again when the map crosses `FAR_Z` and, once far, when the icon has changed its size and the gesture ends. While the story is open the atlas behind it is not drawn again. A return arrow goes round above the icons.
- Maps of screens are not touched: only `.piece` cards change.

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
- The card has one dot for each step (a bar from 25 steps), the told ones filled, the one shown larger; a click on a dot goes to that step. The note is cut to two lines.

## What is not done

- An arrow still crosses the name of a piece that stands between its two ends (the routing is a plain curve), and a return arrow can cross a part title.
- The change at `FAR_Z` is a jump, not a fade.
- The icon is one for each type unless the author names one; only `deepagents-foundation` and the evals map of monobloco name icons so far.
