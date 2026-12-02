# 03: The steps where the flow fails

## Story
As a reader of a system map, I want the steps where the flow fails marked in one colour, each with a note saying what shows it, so that I see where it breaks and how sure that is.

Requires: #1
UI: decided → `ui/boards/MapLevels.html`, state `historia`: the red steps and the "Dónde se pierde" block. The notes drawn on the canvas with dotted lines are not built here.

## Acceptance criteria
- [ ] Given a story whose source marks some steps as failing, when the reader opens the story, then the arrow, the number and the text of each of those steps, and its line in the list, are red, and no other step is red; a failing step stays red while the replay marks it as current or dims it.
- [ ] Given a failing step, when the reader looks at its line in the list, then under it they read the note that says what shows the failure and how sure it is, in the words the map already uses: "checked against the code", "read earlier, not checked again" or "deduced, not checked".
- [ ] Given a source with a failing step that has no note, or whose sureness is not one of `verified`, `read` or `deduced`, when the author runs the check, then it is refused with a message that names the step.

## Plan
- Source: a step of a flow can say that it fails, with a note and how sure it is (the three values the map already uses for risks and decisions). The build copies it to the map unchanged.
- Skill check: a failing step needs a note that is not empty and a known value; the reference of the source gains the field.
- App: the story view paints failing steps with the red the viewer already has for high severity, and adds the note and its sureness under the line in the list. Red is used for nothing else in the story view.
- The evals example gains two failing steps so the browser checks have something red; the session example stays with none and proves that nothing is red without the mark.
- Check in a real browser, including one step of the replay on a failing step.

## Out of scope
- Notes drawn on the canvas next to the arrow, with or without dotted lines.
- A summary block of where the flow fails and how to avoid it.
- What travels and the code source of a step (#4), limits on a story (#5), phases (#16).
- Marking a piece, not a step, as failing; and any change to the atlas or to risks and decisions.
- Session maps and the live updater.

## Suggestions (your call)
- Risks already carry `evidence` with the same three values and their own wording in the "Critical" sheet. The story view should reuse that wording instead of writing it again.

## Decisions
- r4-note-in-list: the note is shown under the step in the list, not on the canvas (assumption: a note on the canvas is one more thing the automatic layout must keep clear; set aside: notes on the canvas as in the preview, which can come as its own story).
- r4-evidence-words: how sure a failure is uses `verified`, `read`, `deduced` (by a source: `skill/references/pieces.md`, the field `evidence`).
- r4-red-only: red means "fails here" and nothing else in the story view (by a source: the backlog's rules).
- r4-no-summary: no "where it fails" summary block (assumption: the red lines of the list already say it; set aside: the block of the preview).
- r4-example: the evals example gets the failing steps; the session example gets none (assumption).
