# 11: The page of a rule

## Story
As a reader of a system map, I want the page of a rule to show its decision table, so that I see what it decides in each case.

Requires: #6
UI: decided → `ui/boards/MapLevels.html`, state `pieza-reglas`: the decision table drawing. Marking a case as deduced follows the amber rule of #7.

## Acceptance criteria
- [ ] Given a piece of type `rule` whose source gives a decision table (a question and its cases, each with the condition, the result, and optionally a note and how sure it is), when its page is built, then it has a section "Decision table" with the question and one row for each case, in the order given, each row with its condition, its result, its note and its evidence when it has them.
- [ ] Given the table of types, when the page of a rule is built, then its list of parts (#7) has a line for the decision table, present or missing; and the same source built twice gives the same page, while a piece with no table has no "Decision table" section.
- [ ] Given a source whose decision table is malformed (no question, no cases, a case with no condition or no result, a note that is not text, an evidence word that is not one of the three the map knows), when the author runs the check, then it is refused with a message that names the piece and the case.

## Plan
- Skill only: the page is a static document. The table is written by code from the data, with the same rules as the sequence and the data model: nothing placed by hand, nothing random, every text escaped.
- A new piece type `rule` in the table of types of #7, with the parts summary, facts, code and `table`; the part `table` is shown as "decision table", present or missing. As with the other parts, a missing one is shown, not refused: only `sequence` is gated (#8).
- A rule lists `table: {question, cases: [{when, result, note?, evidence?}]}`. `when` and `result` are short texts in the author's own words; `evidence` is one of `verified`, `read`, `deduced`, shown with the words the page already uses for how sure something is.
- One condition column only. A table with several conditions is written in the `when` text.
- A map of a session gets no new section, as with the other pages.

## Out of scope
- Several condition columns, merged cells, or deriving the table from code.
- Refusing a rule that has no table (a missing part is shown only).
- Colouring a case as failing; the story view and the atlas.
- Session maps and the live updater (#13).

## Suggestions (your call)
- Keep the table next to the data model drawing in the skill: both are small drawings made of the author's lists.

## Decisions
- r13-type: the new type is `rule` (assumption: the backlog says "the page of a rule" and the table of types is where a type is added; set aside: a free `table` on any piece, because then the table of types could not say a rule needs one).
- r13-table: `table` has a question and cases `{when, result, note?, evidence?}` (assumption: it is what the board shows: question, condition, result with a small note, evidence chip).
- r13-one-condition: one condition column (assumption: the board has one; several are written in `when`).
- r13-evidence-optional: `evidence` is optional and the evidence column is shown only when some case has one (assumption: the author may not know it; an empty column is noise).
- r13-shown-not-failed: a rule with no table says "decision table · missing" and still builds (by the decisions of #7 and #8: only `sequence` is gated).
- r13-deduced: `deduced` may name `table` on a rule (the same list as every part).
- r13-session: no section and no checklist on session maps (as #9 and #10).
- r13-case-name: a case is named by its place, "case N" (1-based), because its condition may be what is missing (assumption: same as "transition N" and "entity N").
- r13-section-place: the "Decision table" section goes after "Datos" and the data model and before "States" and "Sequence" (assumption: next to the other drawings made of the author's lists).
- r13-app-untouched: the app shows a `rule` card as a service (`PIECE_TYPES` falls back) and the reader prints the raw type; no app change here (assumption: the story is "skill only"; a label and a card shape are a separate decision, reported as a risk).
