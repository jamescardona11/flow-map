# 04: What travels in a step and where it comes from

## Story
As a reader of a system map, I want each step to say what travels and where it comes from in the code, so that I can check a step instead of trusting it.

Requires: #1
UI: decided → `ui/boards/MapLevels.html`, state `historia`: the thing between two pieces and the code line under a step of the list. Icons for the thing are not built here.

## Acceptance criteria
- [ ] Given a step whose source says what travels, when the reader opens the story, then the name of that thing is shown with the step on its arrow, set apart from the text of the step, and on its line in the list; a step that says nothing travels shows no such name.
- [ ] Given a step whose source gives where it comes from in the code, when the reader looks at its line in the list, then they read the file and the place in it, written as code; a step with no source says "no source" in amber, and amber is used for nothing else in the story.
- [ ] Given a map that says where its code is and a step whose source names a file or a place that is not found there, when the author runs the check, then the check fails with a message that names the step; building the map still works, as it does today when the code of a piece is not found.

## Plan
- Source: a step can name what travels (a short text) and where it comes from in the code, with the same shape a piece already uses for its code (a file and a pattern in it).
- Skill: the check looks for the place of a step with the same search the build uses for the code of a piece, and reports one that is not found; the build does not refuse it. A step source with a wrong shape is refused like a piece's. The reference of the source gains the two fields.
- App: the story view adds the thing to the tag of the arrow and to the list line, and the code place (or "no source") under the line. The tag gets wider, so the two examples must still come out with no overlap.
- The evals example gains what travels and a source on most steps, and keeps at least one step with neither, so both looks are checked.
- Check in a real browser on both examples.

## Out of scope
- Refusing a story because a step has no source or is too long: that is #5. Here a missing source is shown, not refused.
- Icons for the thing that travels; a thing drawn as its own node between two pieces.
- Opening the file from the story; opening a piece (#6).
- Making a wide story fit its column (#17).
- Session maps and the live updater.

## Suggestions (your call)
- A piece already carries `code` entries that the build checks against the repository and keeps in the lock file. The source of a step should go through that same path, not a second one.

## Decisions
- r5-thing-as-text: what travels is a short text on the tag of the arrow, not a node of its own with an icon (assumption: a node per thing doubles what the automatic layout must place; set aside: the look of the preview, which can come later).
- r5-source-shape: the source of a step has the shape of the code of a piece (by a source: `skill/references/pieces.md`, the field `code`).
- r5-missing-shown: a step with no source says "no source" in amber and is not refused here (by a source: the backlog, where #5 is the refusal; and the design preview, where amber means "deduced or missing").
- r5-wide-story: making a wide story fit is its own story, #17, added to the backlog (assumption: it is a different capability; found by review finding FE2).
- r5-check-not-build: a step source that is not found fails the check and does not stop the build (assumption: today a piece's code that is not found only marks the piece and the build goes on, and the check does not look at it at all; code drifts, and a map must still build. Set aside: refusing the build, and reporting nowhere but the build's output).
- r5-shown-as-written: the list shows the file and the pattern as the author wrote them, not a line number (assumption: it needs no code folder to draw).
- r5-no-lock: the source of a step is not kept in the lock file with a hash (assumption: the criteria ask found or not found; "the code changed" for steps would be another story).
