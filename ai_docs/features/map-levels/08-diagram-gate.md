# 08: The check fails when a piece lacks its diagram with no reason

## Story
As an author of a map, I want the check to fail when a piece lacks its diagram and gives no reason, so that no map is delivered without depth.

Requires: #7
UI: none.

## Acceptance criteria
- [ ] Given a map with a story and a piece of a type that needs a sequence, when no step of the story names that piece with an arrow and the piece gives no reason, then the check fails with a message that names the piece and says it has no sequence.
- [ ] Given such a piece that says why it has no diagram in a short text (`no_diagram`), when the author runs the check, then it passes; and an empty or non-text reason is refused with a message that names the piece and the field.
- [ ] Given a map with no story, a session map, or a piece of a type that does not need a sequence, when the author runs the check, then none of them is judged for a diagram.

## Plan
- Skill only. The table of types of #7 already says which pieces need a sequence; this story reads that table, it does not add a second list.
- The rule sits in the check beside the other shape rules, so a map that breaks it is not built either.
- A piece gains `no_diagram`, a short text with the reason (the same idea as `no_code` for a step); the reference of the source gains it.
- Only maps with a story are judged: that is where a sequence can exist. Older maps keep building.
- The two example stories gain the reasons they need: in the evals example the service no step names, in the session example the person whose only step has no origin.

## Out of scope
- Diagrams of other kinds (#9 to #11) and the rule for them: they plug into the same table later.
- A check on the quality of the diagram.
- Showing the reason on the page.
- Session maps and the live updater (#13); maps with no story.
- A way to switch the rule off.

## Suggestions (your call)
- The same table could say which parts are a diagram (`sequence` today), so #9 to #11 only add a row and this rule needs no change.

## Decisions
- r10-by-table: the rule reads the table of types of #7 (assumption: one source of truth for what a type needs).
- r10-reason-field: the reason is `no_diagram`, a short text on the piece, like `no_code` on a step (assumption: same pattern, smallest thing).
- r10-story-only: only a map with a story is judged (assumption: without a story no piece can have a sequence; judging older maps would break all of them at once).
- r10-refuses-build: a map that breaks the rule is not built (assumption: as the rules of #5: a fault of the writing).
