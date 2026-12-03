# 12: The atlas shows the arrows of the piece I point at and how many pieces have depth

## Story
As a reader of a system map, I want the atlas to show only the arrows of the piece I choose and how many pieces have depth, so that I find my way without a tangle.

Requires: #7
UI: decided → `ui/boards/MapLevels.html`, state `atlas`: the arrows of the chosen piece, the others faded, and the count "7 of 18 with a diagram". The board chooses a piece with a click and lists its arrows in a side panel; here the choice is pointing or focusing (see Decisions), and the side panel is not built.

## Acceptance criteria
- [ ] Given a build of a system map, when it writes the map, then each piece whose type can have a diagram (service, data store, actor, rule) or whose page draws one records which diagrams its page draws (`meta.depth`: a list of `sequence`, `model`, `states`, `table`, in that order, empty when it draws none); the same source gives the same list, a note or an external system that draws none records nothing, and a session map records none.
- [ ] Given a map whose pieces record their depth, when the atlas is open, then it says "N of M pieces have a diagram" and a piece with none carries an amber badge "no diagram"; a map whose pieces record nothing shows neither.
- [ ] Given the atlas of pieces, when the reader points at a piece or moves the keyboard focus to it, then the arrows that do not touch it, and the pieces that are not at the end of one of its arrows, fade; and when the pointer or the focus leaves, everything is as before.

## Plan
- Skill: the build already knows what each page draws (`sequence`, `data_model`, `life_cycle`, `decision_table`); it writes the list into the piece's `meta` in `map.json`, next to `type`, `lines` and `media`. A piece with a hand-written UML diagram in `uml` keeps that apart: it is not counted here.
- App: the viewer counts the pieces whose `meta.depth` is a list, says how many have a non-empty one, and marks the others in the badges row of the card with the amber of #7 ("missing"). A map written before this story has no `meta.depth`: no count, no badge.
- App: fading works on the arrows and cards already drawn: a class on the canvas and on each arrow and card, no redraw, no layout change. Clicking a piece still opens its page as today.
- Pieces in an open level (a piece that opens its inside) behave the same way inside their own level.

## Out of scope
- The side panel of the board (the list of arrows in and out of the piece); choosing a piece by click.
- Counting the hand-written UML diagrams, captures or the story as depth.
- Changing the layout, the order of the pieces, or the flows filter.
- The story view and the pages of the pieces.
- Session maps record no depth and the live updater (#13).

## Suggestions (your call)
- If the fading class is a single attribute on the canvas naming the piece (`data-focus`), the rule is one block of CSS and the viewer-check can read it.

## Decisions
- r14-point-not-click: the choice is pointing or keyboard focus, not a click (assumption: a click already opens the page of the piece and must keep doing so; set aside: a second click mode or a pin).
- r14-fade-not-hide: the other arrows and pieces fade, they are not removed (assumption: the reader keeps the map in view; the board fades the other cards and draws only the chosen arrows, so this is a small departure to keep the layout stable while hovering).
- r14-depth-in-meta: the skill writes `meta.depth` and the app only counts it (assumption: the app and the skill share no code, ADR 0001; the app cannot read the page the skill wrote).
- r14-depth-kinds: `depth` lists the generated diagrams of the page, in the order `sequence`, `model`, `states`, `table` (assumption: they are the diagrams the pages draw today; a new diagram adds a word).
- r14-no-depth-no-count: a map with no `meta.depth` shows nothing new (assumption: older maps keep opening as they are).
- r14-recorded-pieces: the count is over the pieces that record `meta.depth`; a note or an external system, which no type asks a diagram of, records none unless its page draws one (supervisor, `--yolo`, after the executor warned that an amber "no diagram" on every note would be noise; set aside: counting every piece, as the board's "7 de 18" does).
- r14-count-visible: the count is visible without opening a menu (the executor found that `#legend` of a map of pieces lives inside the closed `More` menu); the executor picks the place in the top bar and says where (supervisor, `--yolo`).
- r14-arrow-ids: the arrow lines and labels carry `data-from` and `data-to`, and the canvas a `data-focus` with the id of the piece pointed at, so the fade is one block of CSS and survives an arrow being redrawn (supervisor, `--yolo`).
- r14-data-access: "Who writes and reads it" is a list, not a diagram, and is not counted (supervisor, `--yolo`).
- r14-session-absent: "a session map records none" means the key is absent, not an empty list, so no "0 of N" shows on a session (supervisor, `--yolo`).
- r14-all-piece-maps: the fading applies to every map of pieces, session maps included, because it only reads arrows already drawn (assumption: it changes no data; session maps get no count because they record no depth).
