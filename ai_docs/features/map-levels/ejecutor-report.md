# Ejecutor report: map-levels

Base: `dd0d4ef` · branch `feat/link-session-from-app` · nothing pushed.

## Stories

- **01 — The map opens on the story of one flow**: commit `36270a8`, checklist lines 1–3.

- **02 — Replay the story one step at a time**: commit `2ae7c2f`, checklist lines 1–3 of its story file. See "Story 2" below.
- **03 — The steps where the flow fails**: commit `22a7fe4`, checklist lines 1–3 of its story file. See "Story 3" below.

## Checklist (story 1)

- [x] (1) A system map with a story opens on it: claim as title, each piece once, one numbered arrow per step, the steps listed beside the drawing.
  Tests: `test_builds_a_map_of_kind_system_with_the_story_of_one_flow_…` (skill) and scenario `storyOpensFirst` (browser).
- [x] (2) On the two example stories at 1440 × 900 no text covers another text or a piece, and the drawing is the same when opened again or built again.
  Test: scenario `storyLayoutIsClean`.
- [x] (3) A map with no story opens as today; "Atlas" reaches the map of all pieces and "Story" comes back.
  Test: scenario `storyAtlasToggle`.

## Evidence

- Baseline: `npm test` 146 passed · `python3 -m unittest discover -s skill/tests` 158 OK · `node tools/viewer-check.ts` 64 PASS.
- Red, seen by the supervisor: the unittest failed in 7 subtests (`None != 'system'` twice, five refusals not raised); the three scenarios failed with `timed out: … opens on its story`.
- Green, run by the supervisor: unittest 159 OK · vitest 146 passed · viewer-check 67 PASS, exit 0 · typecheck 48 errors, all in `tools/viewer-check.ts`, the same number as before, none in another file.
- The test files and the two examples have the same `git hash-object` after the code as at the red check.
- Real map: a copy of the evals map (19 pieces) with a story added to its source, built by the skill and opened in Chromium: claim shown, 9 pieces, 8 arrows, 8 steps, no label over a piece or a label, no page error; "Atlas" shows the 19 pieces.

## Test list

Approved by the user. 4 tests against a budget of 4. Added lines: tests 231, examples 369, code about 145. The tests outweigh the code; each of the four is the only proof of a checklist line (line 1 has two because the skill and the app share no code), and the two examples are named by criterion 2.

## Pruned

Nothing.

## Risks seen, no test

- The browser scenarios do not run with `npm test`; they run only when launched by hand.
- The app does not check invalid example maps. The plan asked both sides to; no criterion did. Invalid stories are refused by the skill only.
- The live updater may drop the `story` field when it rewrites a source. Not touched here; it matters for story 13.
- A note of a step shows its backticks as written (`` `POST /experiments` ``); the story view does not format them.
- A story with more than about 6 layers is taller than a 900 px window and scrolls.
- Within a layer, pieces are ordered by the first step that names them, so a larger story can have crossing arrows. In the session example one arrow ends close to two parallel ones; nothing is covered, but it is not tidy.

## Decisions taken

- Three browser scenarios instead of the one the skill allows: the viewer has no other place to observe what is drawn.
- `kind: "system"` is written only for a source with no `session`; a session map is built exactly as before.
- The number of a step comes from its position; a leading "N · " in its title is removed in the story view.
- `story.flow` must be a declared walkthrough, not a trace.
- The examples live once, in `test/map-examples/`, and both sides read them.

## Executor

`--agent=s` (Sonnet), supervised: red and green were run by the supervisor.

## Deviations

- No correction was needed.
- The commit message does not follow the `type(scope):` style of the repo. Changing it means amending, which needs the user's word.
- The plan's "schema of the map" was delivered as the two new fields in `skill/references/schema.md` and `pieces.md`, not as a separate schema file.

## Not verified

- Other window sizes, and stories other than the two examples and the real evals flow.
- Keyboard and screen-reader use of the story view.
- How the story view looks next to the design board beyond the parts in this story (no icons, no phases, no notes on the drawing: those are later stories).

## Refactor suggestions

- Order the pieces of a layer by their parents, to reduce crossings in larger stories.
- `viewer.html` and `tools/viewer-check.ts` are each over 3,000 lines; the `data-*` names of the story view are a contract between the view and the scenarios.

## Story 2

Base: `d4eca04`. Commit `2ae7c2f`. Only `src/viewer/story-reader.html` (+47 −6) and `tools/viewer-check.ts` (+132) changed.

- [x] (1) "Next"/"Back" or the arrow keys replay one step at a time; the current step is marked, later ones dimmed, the counter reads "Step k of N". Test: `storyReplaySteps`.
- [x] (2) "Show all" or Escape bring back every step; "Back" stops at step 1 and "Next" at the last. Test: `storyReplayLeavesAndStopsAtTheEnds`.
- [x] (3) A click on a step of the list goes to that step. Test: `storyReplayJumpsToClickedStep`.

Evidence: red seen by the supervisor (no counter, no "Next" control, no marks); green run by the supervisor: viewer-check 70 PASS, vitest 146, unittest 159 OK, typecheck 48 errors as before, none outside `tools/viewer-check.ts`. The test file has the same `git hash-object` at red and at green.

Test list: approved by the user, 3 tests against a budget of 3, with one case added inside test 2 by the supervisor (the keys do nothing to the story while the atlas is shown). Tests 132 lines, code 47: each scenario is the only proof of one line.

Seen by eye on the evals example at steps 1, 5 and 8: the current step is clear, later steps are dimmed and readable, disabled buttons look unavailable, nothing moves. The session example was not looked at by eye.

Changes to story 1 that came with it: the lines of the list got padding, a hover and a smaller gap, and the arrowhead takes the colour of its arrow.

Risks seen, no test: the lines of the list are clickable with the mouse only (keyboard users have Back, Next and the arrow keys); the viewer's keys `t`, `e`, `f`, `0`, `+`, `-` still act over the story view, as before this story.

Environment: the Playwright browser cache (`~/Library/Caches/ms-playwright`) was found in the Trash during this run; the scenarios ran from a copy in the session scratchpad through `PLAYWRIGHT_BROWSERS_PATH`.

## Story 3

Base: `c90ff4a`. Commit `22a7fe4`.

- [x] (1) A failing step is red in its arrow, number, text and list line, and nothing else is; it stays red while the replay marks or dims it. Test: `storyReplaySteps`, extended.
- [x] (2) Under the line of a failing step the reader sees the note and how sure it is, in the map's words. Test: `storyOpensFirst`, extended.
- [x] (3) The check refuses a failing step with no note or an unknown sureness, naming the step. Test: `test_refuses_a_failing_step_with_no_note_or_with_a_sureness_it_does_not_know_naming_the_step`.

Evidence: red seen by the supervisor (the unittest in 5 subtests; `storyOpensFirst`, `storyReplaySteps` and, through the shared helper, `storyReplayJumpsToClickedStep`: "not red, expected red", note missing); green run by the supervisor: unittest 160 OK, vitest 146, viewer-check 70 PASS, typecheck 48 errors as before, none outside `tools/viewer-check.ts`. Test files and examples have the same `git hash-object` at red and at green.

Test list: approved by the user, 3 tests against a budget of 3, nothing pruned. Added lines: tests and example 55, code and reference 23.

Seen by eye on the evals example with all steps shown: steps 6 and 7 are red in the drawing and in the list, each with its note and a chip ("checked against the code", "deduced, not checked"); nothing else is red. Steps 6 current and 3 current were looked at by the executor, not by the supervisor.

Decisions taken: a step carries `fails: {note, evidence}`; the red is the viewer's high-severity text red; a dimmed failing line is less dimmed than a plain one (.65 against .4) so its note stays readable; the three phrases for sureness moved to the top level of the viewer so the story view and the "Critical" sheet share them (the only edit to `viewer.html`).

Not verified: the word for `read` in a browser (the example has two failing steps); the real evals map with failing steps (its source has none yet).

Risks seen, no test: none new.

## After the review

`/cc-review` ran on `dd0d4ef..aa4ff4f` (Spec, Standards, Backend, Frontend; static reading only). `/simplify` followed, commit `340d2ee`: one name per thing in the story view, the red and the arrow look in one place, the viewer's label spots shared, a trace told by its own mark. It closed ST3 and ST4.

Findings fixed, each as its own run in "reproduce a finding" mode, red and green run by the supervisor:

- **BE1** — commit `21fdb4c`. A story flow or a sureness that is not a text is refused with a message, not a crash. Two rows added to the existing refusal tables; unittest 160 OK.
- **FE1** — commit `2cd95c6`. The atlas keys are not heard while the story covers it. Scenario `storyKeepsTheAtlasKeysOut`. The red showed more than the reviewer said: `t` started the tour over the story and swallowed ArrowRight; `s` started the study; `e` turned Connections off. Tab, Enter and Space on the story's buttons were checked in a browser by the executor, not by the supervisor.
- **FE2** — commit `0c8b3dd`. A story wider than its column scrolls beside the list. Scenario `storyDrawingStaysBesideItsSteps`. Reproduced with 4 pieces in one layer at 1440 × 900. Not reproduced for the evals example at 1280 × 800: only empty space of the drawing box went past the column; that row stays as a guard.

Final suites after FE2: unittest 160 OK, vitest 146, viewer-check 72 PASS, typecheck 48 errors as before.

Left by FE2, not fixed: in a wide story the piece at the edge is cut with nothing that says it scrolls, and the horizontal scrollbar sits below the fold at 900 px.

Open from the review: BE4 (decision: `kind` in map.json against the catalog's own kinds; also ST2), BE2, BE3, SP1, ST1, ST5, FE3, FE4, FE5 (confirmed in passing: Tab walks the atlas under the story), and the questions SP2, SP3, Q1. The same crash as BE1 remains for the `evidence` of risks and decisions, which is older than this work.

## Story 4

Base: `012b00d`. Commit `bec43fc`.

- [x] (1) A step shows what travels on its arrow, apart from its text, and on its line of the list; a step where nothing travels shows no name. Test: `storyOpensFirst`, extended.
- [x] (2) The line of a step shows the file and the place as code, or "no source" in amber; amber is used for nothing else. Test: `storyOpensFirst`, extended.
- [x] (3) With a code folder, a step whose file or place is not found fails the check, naming the step; the build still works. Test: `test_the_check_reports_a_step_whose_code_is_not_found_in_the_repo_naming_the_step_and_the_build_still_works`.

Criterion 3 was rewritten before the test list was approved: the first wording said "the same way the code of a piece is reported", and the executor showed with a probe that today the check does not look at a piece's code at all and the build only marks it.

Evidence: red seen by the supervisor (unittest 8 subtest failures: 2 rows of the new test and 6 shape rows; `storyOpensFirst` on the missing name, place and "no source"); green run by the supervisor: unittest 161 OK, vitest 146, viewer-check 72 PASS, typecheck 48 errors as before. Tests and fixtures have the same `git hash-object` at red and at green.

Test list: approved by the user, 2 tests against a budget of 3, plus three additions inside existing tests: the names count in the overlap check, the replay dims them, six shape rows in the malformed-source table. The overlap and replay guards could not be red before the code (the element did not exist); they passed with the names drawn.

Seen by eye on the evals example, all steps shown: names sit under the text of each tag; steps 3 and 4 say "no source" in amber and nothing else is amber; steps 6 and 7 stay red.

What is not good, seen in the same capture:
- The tag of step 8 ("The scores are saved") sits beside the piece "Experiment runner", away from its own arrow. Nothing overlaps, so the test passes, but a reader cannot tell which arrow it belongs to. The wider tags pushed it off the line.
- The list is now taller than a 900 px window: it scrolls inside its own column and step 8 is below the fold. The executor added that scroll (not in the plan) because a click on a far line scrolled the whole story and moved the drawing.

Decisions taken: `travels` is a short text, `code` one object `{path, pattern}`; the list shows them as written, no line number; no code folder, no check; the step source is not kept in the lock file; the note the app gives Claude gains `travels` and tells it not to write `code` on a step, since it cannot read the code from there.

`read_code` (the search for a piece's code) was refactored to share one search with the step check. It has no test; the executor compared the old and new versions on the same inputs and got identical output and lock. The supervisor did not repeat that comparison.

Refactor suggestions: split `storyOpensFirst` (about 110 lines, four behaviours); give `read_code` a test of its own.

## Next step

Next: story 17, a story with many pieces side by side fits beside its list. It should also bring a tag back onto its own arrow.
