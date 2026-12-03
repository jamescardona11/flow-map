# 06: Open a piece from the story and see its sequence

## Story
As a reader of a system map, I want to open a piece from the story and see the sequence of its main operation, drawn from the story, so that I understand how that piece works inside.

Requires: #1
UI: decided → `ui/boards/MapLevels.html`, state `pieza-servicio`: only the sequence diagram section is built here, not the list of what a page must have (#7).

## Acceptance criteria
- [ ] Given a system map with a story, when the reader clicks a piece in the drawing of the story, then the page of that piece opens over the story, and closing it returns to the story at the same replay step.
- [ ] Given the page of a piece that some steps of the story name with an arrow, when it is built, then it has a section "Sequence" with a drawing: one column for the piece and one for each piece it talks to in those steps, and one numbered arrow for each such step, in the order of the story, each with the text of its step.
- [ ] Given a piece that no step of the story names with an arrow, or a map with no story, when its page is built, then it has no "Sequence" section; and the same source built twice gives the same drawing.

## Plan
- Skill: the build draws the sequence of each piece from the steps of the flow the map names as its story and puts it in the page of the piece. The drawing is made by code from the steps alone: nothing is placed by hand, nothing is random.
- App: in the story view a click on a piece of the drawing opens its page with the viewer's existing way of opening a piece, and the story keeps its state under it.
- The sequence uses only the steps that have an origin and name the piece as origin or destination; a step with no origin is not an arrow.
- The two example stories already carry what is needed; the browser check uses the evals example.

## Out of scope
- The list of what a page must have, marking what is missing (#7); the check that fails without a diagram (#8).
- The drawings that belong to one type of piece (a data model, states, a decision table: #9 to #11). Every piece named by a step gets the sequence, whatever its type.
- A sequence for a piece from a walkthrough that is not the story.
- Opening a piece from the list of steps, or from the replay controls.
- Session maps and the live updater (#13).

## Suggestions (your call)
- The page already supports UML diagrams a person writes and renders; the sequence of this story is a second kind of diagram on the same page, generated. Keep them apart so a hand-written one is never overwritten.

## Decisions
- r8-skill-draws: the sequence is drawn by the skill into the page, not by the viewer (assumption: the page is a static document the skill already writes, with its own zoom for diagrams; set aside: drawing it in the app, which would need a second page renderer).
- r8-click-piece: a click on a piece of the drawing opens its page (assumption: the story drawing is where the reader meets pieces; the list line already means "go to this step").
- r8-story-only: only the steps of the story flow feed the sequence (assumption: other walkthroughs are older and untested against the writing rules of #5).
- r8-text: each arrow of the sequence carries the title of its step without the "N · " prefix and its number (assumption: same text as the story view).
- r8-every-type: every piece named with an arrow gets the sequence, whatever its type (assumption: the criteria say so, and a registry of types is #7; set aside: no sequence for a data store).
- r8-numbers: an arrow keeps the number of its step in the story, not a new count (assumption: the reader sees the same number in both places).
- r8-heading: the section is called "Sequence" although the other headings of the page are Spanish (by the decision above; a deviation to settle with #14, which fixes the language of the fixed titles).
- r8-self: a step whose origin is its own piece is not an arrow of the sequence (assumption: it would be a zero-length line).
- r8-keys: while a page is open over the story, the keys of the replay do nothing (assumption: otherwise "back to the same step" fails as soon as the reader presses an arrow key while reading).
