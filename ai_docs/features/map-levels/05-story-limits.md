# 05: The check keeps a story readable and checkable

## Story
As an author of a map, I want the check to reject a story that is too long, has a condition in a verb or has a step with no source, so that every story stays readable and checkable.

Requires: #4
UI: none.

## Acceptance criteria
- [ ] Given a map whose story has more than 12 steps, when the author runs the check, then it is refused with a message that says how many steps the story has and that 12 is the most.
- [ ] Given a story with a step whose text holds a condition ("if", "unless", "otherwise", "else", or in Spanish "si", "a menos que", "en caso de"), when the author runs the check, then it is refused with a message that names the step and the word, and says a story tells one case with no branches.
- [ ] Given a story with a step that has no place in the code and gives no reason for it, when the author runs the check, then it is refused with a message that names the step; a step that says why it has no code (for example, a person does it by hand) passes.

## Plan
- Skill only. The three rules apply to the flow the map names as its story, and to no other flow: a map with no story is checked as today.
- They are authoring rules, so they sit with the other shape rules of the check: a story that breaks one is not built either.
- A step gains a short text that says why it has no code. The reference of the source gains that field and the three rules.
- The condition words are matched as whole words, whatever their case, in the title of the step, which is the text the story draws. The note of a step is free prose and is not judged.
- The two example stories must pass: the evals example has two steps with no code, which gain their reason.

## Out of scope
- Showing the reason in the story view: a step with no code still reads "no source" there. It can follow as its own small change.
- Warning instead of refusing; a way to switch a rule off.
- Judging flows that are not the story, traces, or session maps.
- Any other writing rule (a step with two verbs, a step with no origin, the length of a text).
- The recipe of the skill (#14).

## Suggestions (your call)
- The check already has one loop over the steps of every flow, with a message format "walkthrough <id> step <n>". The story rules should use that loop and that format, not a second pass.

## Decisions
- r7-twelve: the most is 12 steps (by a source: the Domain Storytelling guidance the redesign follows, and the backlog discussion that fixed "max 12 steps").
- r7-words: a condition is a fixed list of words in English and Spanish (assumption: maps are written in both; a list is checkable and explains itself; set aside: "or"/"o" and "when"/"cuando", which are too common in plain sentences).
- r7-reason: a step with no code passes when it says why (assumption: a step done by a person or by an outside system has no code to point at; without this the rule would force authors to invent a place. Set aside: every step must have code).
- r7-refuses-build: a story that breaks a rule is not built (assumption: unlike a code place that moved, these are faults of the writing and do not appear by themselves over time).
- r7-story-only: only the flow named as the story is judged (assumption: other flows are older walkthroughs that never promised this).
- r7-no-sino: "sino" is not in the list (assumption: in Spanish it means "but rather", a contrast and not a condition; "si no", the condition, is caught by "si". It was in the first wording by mistake).
- r7-title-only: only the title of a step is judged for conditions (assumption: the title is what the story draws on the arrow; the note is prose, and the session example already has "Nothing else broke." in a note, which is not a branch. Set aside: title and note).
- r7-field: the reason is the field `no_code`, a short text on the step (assumption).
