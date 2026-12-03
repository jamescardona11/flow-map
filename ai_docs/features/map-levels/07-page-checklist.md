# 07: The page lists what it must have and marks what is missing

## Story
As a reader of a system map, I want the page of a piece to list what it must have and to mark what is missing or only deduced, so that I know how far to trust it.

Requires: #6
UI: decided → `ui/boards/MapLevels.html`, state `pieza-servicio`: the block that lists the parts of the page. Amber means "deduced or missing" and nothing else.

## Acceptance criteria
- [ ] Given the page of a piece of a system map, when it is built, then it has a section "What this page has" with one line for each part its type must have, saying whether that part is present or missing; a missing part is marked in amber and a present one is not.
- [ ] Given a piece whose source says that a part was deduced and not read from the code, when its page is built, then the line of that part says "deduced" in amber, and the part itself stays on the page.
- [ ] Given a source that says a part was deduced for a piece whose type does not need that part, or names a part that does not exist, when the author runs the check, then it is refused with a message that names the piece and the part.

## Plan
- Skill: a table of piece types written once, saying for each type which parts its page must have. The parts are: summary, facts (what it holds or does), code, sequence (from the story, #6), and, for a data store, what it stores. Nothing else is required here.
- A piece can list in `deduced` the parts it did not read from the code; the check validates the list against the table of its type.
- The page writes the section right under the summary; the block says present, missing or deduced for each part, in the words the viewer already uses for how sure something is.
- The table is the only place that knows what a type needs; the page and the check both read it. The diagrams of #9 to #11 will add parts to it.
- The two example stories and the real shape of a map with no story must keep building: pieces of a map with no story are listed too, with `sequence` required only when the map has a story.

## Out of scope
- Failing the check when a part is missing (#8): here a missing part is shown, not refused.
- The data model, states and decision table diagrams (#9 to #11).
- Showing the list in the story view or in the atlas.
- Session maps and the live updater (#13).
- Changing the order of the existing sections of the page.

## Suggestions (your call)
- The table of types is where #8, #9, #10 and #11 plug in; keep it a plain table of data, not code per type.

## Decisions
- r9-table: one table of types in the skill says what each page must have (assumption: the backlog rule "a registry of piece types"; set aside: a list per piece).
- r9-parts: the parts are summary, facts, code, sequence and, for a data store, what it stores (assumption: they are what the page already writes, plus the sequence of #6; nothing new to author).
- r9-by-type: service needs summary, facts, code and sequence; data store needs summary, facts and code; external needs summary and facts; actor needs summary and sequence; note needs only summary (assumption: an outside system has no code of ours; a person has no facts to list; a note is prose).
- r9-deduced: the author says what is deduced with a list `deduced` on the piece (assumption: smallest thing that records "not read from the code"; set aside: a field per part).
- r9-amber: missing and deduced share amber with different words (by a source: the design preview, "amber means deduced or missing").
- r9-no-story: without a story, `sequence` is not required of anyone (assumption: a map with no story has no sequence to ask for).
- r9-shown-not-failed: a missing part is shown only; refusing is #8 (by a source: the backlog).
- r9-words: a part reads `present`, `missing`, or `deduced, not checked` (the words the viewer already uses for how sure something is); the heading is "What this page has", in English among Spanish headings (a deviation to settle with #14).
- r9-missing-wins: a part listed as deduced that is also missing reads `missing` (assumption: nothing was deduced if there is nothing there).
- r9-deduced-anywhere: `deduced` is validated against the table of the piece's type only, whether or not the map has a story (assumption: the simplest rule; it names what criterion 3 asks).
- r9-no-session: pages of session maps do not get the section (assumption: same as the sequence; the live updater is #13).
- r9-database-facts: for a data store the part `facts` is shown as "what it stores" (assumption: no new field; #9 adds a part when it needs one).
- r9-code-present: `code` is present when the source gives anchors, found or not (assumption: whether it is found is a different mark the page already has).
