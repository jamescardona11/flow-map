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

## Story 17

Base: `783a7bf`. Commit `aaa7c2c`. Only `src/viewer/story-reader.html` (+57 −27) and `tools/viewer-check.ts` (+101 −11) changed.

- [x] (1) A story with five pieces in one layer fits its column at 1440 × 900: no sideways scroll, no piece cut, no overlap. Tests: `storyDrawingStaysBesideItsSteps` (fit) and `storyLayoutIsClean` (overlap), both extended.
- [x] (2) The tag of each step touches the line of its own arrow, in both examples and the wide story. Test: `storyLayoutIsClean`, extended.
- [x] (3) Past the smallest spacing the drawing scrolls sideways; on a resize it is laid out again, keeps the replay step, and the same width gives the same drawing. Tests: `storyDrawingStaysBesideItsSteps` (six in a layer) and the new `storyIsLaidOutAgainWhenTheWindowChanges`.

Measured before the change, in a browser: in the evals example the tag of step 8 was 56 px from its arrow and the tag of step 6 was 10 px; a five-wide story was 1450 px in a 972 px column.

Evidence: red seen by the supervisor on the three scenarios; green run by the supervisor: viewer-check 73 PASS, vitest 146, unittest 161 OK, typecheck 48 errors as before.

**A test was changed after the red, with the supervisor's permission.** `storyIsLaidOutAgainWhenTheWindowChanges` failed 8 of 8 with the new code on one assertion. Cause: at 1280 it waited for "the drawing scrolls", which the old 1440 drawing already satisfied, so it captured the drawing before it was laid out again. The one change allowed: wait for "it scrolls and its width differs from the one at 1440". The supervisor checked that the file before the change was the fingerprinted red version, that the diff is only that, and that the changed scenario still fails against the old production file ("at 1280 the drawing was not laid out again"). It then passed 3 of 3 for the supervisor and 5 of 5 for the executor.

Test list: approved by the user, 3 tests against a budget of 3, with one case added by the supervisor (a resize while the atlas is shown). The old row of finding FE2 changed meaning: four in a layer now fits; the case that scrolls is six.

How it works: the space between pieces shrinks from 290 to 190 px with the width of the column; a tag is placed only on its own arrow, and when no spot is free the gap between the two layers grows by 30 px and everything is placed again, at most 12 times; on a resize the drawing is rebuilt, and if the story is hidden, when it is shown again.

Seen by eye at 1440 × 900 (evals and five-wide): every tag is on its arrow. What is not good:
- Where several arrows leave one piece, their tags crowd just under it and cover the start of the arrows (evals: steps 5, 6, 8; five-wide: steps 5, 6, 8, 9, 10). Each tag touches its own arrow, so the test passes, but telling them apart takes effort. The test cannot see this, as its "misses" said.
- The evals drawing grew 90 px; at 900 px high the story now scrolls about 120 px down (it was about 30).
- `scrollbar-gutter: stable` reserves the space of the vertical scrollbar so the width does not change when it appears. On macOS nothing shows; with classic scrollbars a blank strip stays on the right. The test browser hides scrollbars, so no test sees it.

Not verified: a real drag of the window edge by hand (the executor fired 20 quick resizes and the result equalled a fresh open); a real Chrome with classic scrollbars; the session and six-wide captures were not looked at by the supervisor.

Refactor suggestion, now the third time: the layout as a function with no page around it.

## Second cleanup

`/simplify` on `340d2ee..aaa7c2c`, commit `033c847`: each tag is measured once however many times the drawing is placed again; one function decides when to draw (first drawing, resize, back from the atlas); sizes and paddings have names; the skill reads each code file once per build; one helper for "is one of". The helper also closed the rest of BE1 (the `evidence` of risks and decisions). Suites after it: unittest 161, vitest 146, viewer-check 73.

Left alone, each needs a decision: replacing the try-again layout loop by a direct computation; one predicate for the atlas keys in place of the allow-list guard; two panes in place of three nested scroll areas; the app receiving the resolved place of a step's code; de-duplicating helpers inside the browser checks.

## Story 5

Base: `033c847`. Commit `a8e33cc`. Skill only.

- [x] (1) A story of more than 12 steps is refused, saying how many it has. Test: `test_refuses_a_story_of_more_than_12_steps_…`.
- [x] (2) A step whose title holds a condition word is refused, naming the step and the word. Test: `test_refuses_a_story_step_whose_title_holds_a_condition_word_…`.
- [x] (3) A step with no code and no reason is refused; one that says why passes. Test: `test_refuses_a_story_step_with_no_code_and_no_reason_…`.

The list of words changed before the test list was approved: "sino" was removed (it means "but rather"; "si no" is caught by "si"), and a passing row keeps it out.

Evidence: red seen by the supervisor (164 tests, 12 failures: 1 + 10 + 1, each "ok" where a refusal was expected); green run by the supervisor: unittest 164 OK, vitest 146, viewer-check 73 PASS, typecheck 48 errors as before. `skill/tests/test_pieces.py` has the same `git hash-object` at red and at green.

Test list: approved by the user, 3 tests against a budget of 3, nothing pruned.

Deviation, allowed by the supervisor: the new rule refused the wide stories that three browser scenarios build (their extra steps had no code and no reason), so the maps were not built and the scenarios failed. One line of `tools/viewer-check.ts` changed: the extra step of `evalsWithMorePieces` gained `no_code`. The supervisor checked that the diff of that file is that line only; no expectation changed.

Decisions taken: only the title of a step is judged for conditions; the reason is the field `no_code`; a story that breaks a rule is not built; only the flow named as the story is judged, never a trace; one message per step.

On a copy of the real evals map with a story added (the original was not written), `--check` prints one line for each of its 8 steps: "no code and no reason: say why in no_code". None of its steps has code today. No title holds a condition word.

Risks seen, no test:
- False positives a fixed list cannot avoid: "else" in "someone else", "if" as an identifier, "Si" as a name. Only titles are judged.
- The session example needed a reason on all six steps. A real session map will be the same; story 13 must decide whether session maps are exempt.
- The story view still says "no source" for a step that gives a reason.
- The note the app gives Claude does not list `no_code`.

## Story 6 (run under `--yolo`: the test list was pruned by the supervisor, not read by the user)

Base: `1f5d97a`. Commit `c10757a`.

- [x] (1) A click on a piece of the story opens its page over the story; closing returns to the same replay step; while the page is open the replay keys do nothing. Test: `storyPieceOpensItsPage`.
- [x] (2) The page of a piece named by steps with an arrow has a "Sequence" section: columns, numbered arrows in story order, the text of each step. Test: `test_a_piece_page_draws_one_column_…`.
- [x] (3) No section for a piece no step names with an arrow, nor with no story; the same source gives the same page. Test: `test_a_piece_page_has_no_sequence_…`.

Evidence: red seen by the supervisor (unittest 166 with 6 failures; the scenario failing for the missing click and for the arrow key moving the replay); green run by the supervisor: unittest 166 OK, vitest 146 (twice), viewer-check 74 PASS, typecheck 48 errors as before. Test files have the same `git hash-object` at red and at green. One vitest run of the executor failed once and passed three times after: not attributed.

Decisions taken (story file, r8-*): every piece named with an arrow gets a sequence, whatever its type (the story's out-of-scope line said otherwise and was corrected); arrows keep the step number of the story; the heading is "Sequence" among Spanish headings (settle in #14); a step whose origin is its own piece draws nothing; the replay keys are off while a page is open.

Seen by eye (executor, supervisor looked at `runner`): the sequence of `runner` shows 4 (right to left), 5, 6 and 8 under the summary. With five columns the panel scales the drawing to about 0.73, so the text is about 9 px; the enlarged view fixes it. A 150-character title wraps in two lines.

Risks seen, no test: the pieces of the story are clickable with the mouse only; the drawing is estimated by characters, not measured, so very long words are cut.

## Story 7 (`--yolo`: test list pruned by the supervisor)

Base: `46f8efc`. Commit `2bc2bac`. Skill only.

- [x] (1) The page of a piece has "What this page has": one line per part its type needs, present or missing, missing in amber. Test: `test_a_piece_page_lists_under_its_summary_…`.
- [x] (2) A part listed in `deduced` reads "deduced, not checked" in amber and stays on the page; a deduced part that is also missing reads missing. Test: `test_a_part_the_source_lists_as_deduced_…`.
- [x] (3) `deduced` naming a part the type does not need, a part that does not exist, or a malformed list is refused, naming the piece. Test: 7 rows added to `test_a_malformed_source_is_reported_…`.

Evidence: red seen by the supervisor (unittest 168: 17 failures and 1 error); green run by the supervisor: unittest 168 OK, vitest 146, viewer-check 74 PASS, typecheck 48 as before; the test file has the same `git hash-object` at red and green.

Decisions (story file, r9-*): `TYPES` became the one table of parts per type (service: summary, facts, code, sequence; data store: summary, "what it stores" (= `facts`), code; external: summary, facts; actor: summary, sequence; note: summary); `deduced` is a list on the piece, validated against its type only; a map with no story requires no sequence of anyone; session maps get no section; `code` is present when anchors are given, found or not; labels are English among Spanish headings (settle in #14).

Seen by eye: the page of `runner` shows `facts · missing` and `code · missing` in amber, `summary` and `sequence` present. On a copy of the real evals map (no story): 52 lines, 49 present, 3 missing (`facts` of two services and one external). Every piece of the two examples shows amber on `facts` and `code` because the examples have neither: honest, and noisy.

Risks seen, no test: the page already used amber for "code changed", "not found" and "replaced", so amber is not yet only "deduced or missing"; `TYPES` has a twin `PIECE_TYPES` in `viewer.html` with no link between them.

## Story 8 (`--yolo`: test list pruned by the supervisor)

Base: after story 7. Commit `c5da28a`. Skill only.

- [x] (1) With a story, a piece of a type that needs a sequence that no step names with an arrow and gives no reason fails the check, naming the piece. Test: `test_refuses_a_story_piece_that_needs_a_sequence_…`.
- [x] (2) With `no_diagram` it passes; an empty or non-text reason is refused naming the piece and the field. Tests: same test and 3 rows of the malformed-source table.
- [x] (3) No story, a session map, or a type that needs no sequence are not judged. Test: `test_judges_no_piece_for_a_diagram_on_a_map_with_no_story_…`.

Evidence: red seen by the supervisor (170 tests, 7 failures); green run by the supervisor: unittest 170 OK, vitest 146, viewer-check 74 PASS, typecheck 48 as before; the test file has the same `git hash-object` at red and at green.

Deviation, checked by the supervisor: three existing tests got `no_diagram` data in Phase 1 (the piece that has no sequence on purpose); the supervisor compared the removed lines: exactly those three lines, each extended, no assertion changed. The two examples gained `no_diagram` on `sampler` and `person`.

On a copy of the real evals map with a story added, `--check` prints 16 lines: 8 for the steps without code (story 5) and 8 for the services the story does not name: sampler, policy, entradas, dataset, optimizer, blind, monitoring, local. Three of them (sampler, policy, entradas) are named in the second walkthrough, which is not the story, so they still fail: the intended reading.

Risks seen, no test: a story flow whose `steps` is not a list gives every service a "no sequence" line on top of its own problem (noise on a map already refused); the table of types and the `have` dict of the checklist both know the parts: when #9 to #11 add diagram parts they should become one part → predicate map.

## Story 9 (`--yolo`: test list pruned by the supervisor)

Commit `b3fb3e0`. Skill only.

- [x] (1) A data store that lists `entities` gets a "Data model" section: one box per entity, in the order given, with its name and fields. Test: `test_a_data_store_page_draws_one_box_for_each_entity_…`.
- [x] (2) "Who writes and reads it": arrows of kind `write` into the store and `read` out of it, with their labels; "Nobody writes it." / "Nobody reads it." Test: `test_a_data_store_page_lists_who_writes_it_and_who_reads_it_…`.
- [x] (3) The table of types has a `model` part for data stores, shown present or missing; malformed `entities` are refused naming the piece and the entity. Tests: the checklist test and the malformed-source table, extended.

Evidence: red seen by the supervisor (172 tests, 10 failures); green run by the supervisor: unittest 172 OK, vitest 146, viewer-check 74 PASS, typecheck 48 as before; same `git hash-object` of the test file at red and green.

Deviation, checked in the diff: two existing lines of tests changed in Phase 1: the data of a `ledger` store added to the nodes of the checklist test, and the expected list of a data store in that test, which gained the line `data model · missing`. That second one is an assertion change, caused by the new part of the table of types; no other expected value changed.

Decisions: `read` goes from the store to whoever reads it (the criterion's "out of it"); an author who draws it the other way sees "Nobody reads it." with no warning (documented in `pieces.md`); `entities` on a piece that is not a data store is shape-checked and ignored; no new sections on session maps (checked by hand, no test); `fields` is required but may be empty.

Seen by eye (supervisor): five entities in a grid of three columns, the long field wrapped in its box, the list says "data model · present". Rough edges: boxes of a row stretch to the tallest one, so some have empty space; the label "Reads" sits tight under the last line of "Writes".

Not true of the examples: neither example has `entities`, so the real example store says "data model · missing" and "Nobody reads it."; no browser scenario shows a model.

## Story 10 (`--yolo`: test list pruned by the supervisor)

Commit `a099ff6`. Skill only.

- [x] (1) A piece that lists `states` and `transitions` gets a "States" section: one box per state, one labelled arrow per transition. Test: `test_a_piece_page_draws_one_box_for_each_state_and_one_arrow_for_each_transition_…`.
- [x] (2) The same source gives the same drawing; no states, no section (also none on session maps). Test: `test_the_same_source_gives_the_same_states_drawing_twice_…`.
- [x] (3) Malformed states or transitions are refused naming the piece and the problem: 11 rows added to the malformed-source table.

Evidence: red seen by the supervisor (174 tests, 13 failures, no existing line changed); green run by the supervisor: unittest 174 OK, vitest 146, viewer-check 74 PASS, typecheck 48 as before; same `git hash-object` of the test file at red and green; `PYTHONHASHSEED` 1 and 2 give identical pages. Added lines: tests 113, code 137.

Decisions: first state is the start; a transition into the start never counts for layers; `states` is optional and adds no line to "What this page has"; unreachable states go in column 0; two loops on one state are nested.

Seen by eye (supervisor): the 7-state example reads, with no line over a box; lines cross each other and a label sits close to a neighbouring stub. A 12-state, 20-transition drawing is complete but crowded (tracks over labels); `pieces.md` says it reads well up to about 8 states and 14 transitions.

Risks seen, no test: two stubs in one gap can lie on the same y when their points coincide (not seen in the captures); the layer rule is a Python copy of `placePieces` kept alike by convention only (ADR 0001 forbids sharing code); `life_cycle` is ~85 lines and should split route planning from drawing if it grows.

## Story 11 (`--yolo`: test list pruned by the supervisor)

Commit `99f254c`. Skill only.

- [x] (1) A `rule` piece that gives `table: {question, cases}` gets a "Decision table" section: the question and one row per case in the order given, with note and evidence only where given. Test: `test_a_rule_page_draws_a_decision_table_…`.
- [x] (2) The table of types has the part `table` ("decision table") for `rule`, present or missing; same source, same page; no table, no section (also none on session maps). Tests: the new one and the checklist test, extended.
- [x] (3) A malformed table is refused naming the piece and "case N": 16 rows added to the malformed-source table, plus a valid rule that must pass.

Evidence: red seen by the supervisor (175 tests, only the 3 approved tests failing, test file +85/-0); green run by the supervisor: unittest 175 OK, vitest 146, viewer-check 74 PASS, typecheck 48 as before; same `git hash-object` of the test file at red and green; `PYTHONHASHSEED` 1 and 2 give identical pages. Added lines: tests 85, code 35 (+5 doc rows).

Decisions: a case is named by its place ("case N"); the evidence column shows only when some case has evidence; an empty `note` is refused; a `table` on a piece that is not a `rule` is checked and not drawn; two CSS lines keep the first column of the table from being squashed by the facts table rule.

Seen by eye (supervisor): the page reads well: question, header, three rows, long condition wraps, evidence chips on one line, escaped text shows as text.

Risks seen, no test: the app shows a `rule` card as a service (`PIECE_TYPES` in `viewer.html` falls back) and the reader prints the raw type; a label and a card shape are one `PIECE_TYPES` entry plus CSS and a viewer-check scenario, left as a separate decision. The `have` dict of the checklist and `check` grow one entry per part.

## Story 12 (`--yolo`: test list pruned by the supervisor)

Commit `ef83cc3`. Skill and app.

- [x] (1) The build writes `meta.depth` for each piece whose type can have a diagram (a type with `sequence`, `model` or `table` in the table of types) or whose page draws one; a note or external system that draws none records nothing; a session map records none. Test: `test_a_piece_records_the_generated_diagrams_of_its_page_…`.
- [x] (2) The atlas says "N of M pieces have a diagram" in the top bar and marks a piece with none with an amber "no diagram" badge; a map that records no depth shows neither. Scenario: `atlasCountsThePiecesThatHaveADiagram`.
- [x] (3) Pointing at a piece or moving the keyboard focus to it fades the arrows and pieces not around it; leaving restores; a click still opens the page. Scenario: `atlasFadesWhatIsNotAroundThePieceYouPointAt`.

Evidence: red seen by the supervisor (176 python tests, 1 failure; both scenarios FAIL for missing behaviour; test files only additions); green run by the supervisor: unittest 176 OK, vitest 146, viewer-check 76 PASS and 0 FAIL, typecheck 48 as before; the two new scenarios fail against the production code of the previous commit (stashed) and `storyAtlasToggle` passes there; `PYTHONHASHSEED` 1 and 2 give identical `map.json`. Added lines: tests 129, code 48 (+1 doc row).

Deviations, checked by the supervisor: (a) the new scenario `atlasCounts…` had a bug of its own from Phase 1 (it read `document.body.textContent`, which includes the inline script of the viewer, so the older-map half passed by chance before the code existed); fixed in two lines inside the new scenario. (b) `storyAtlasToggle`, an existing scenario, compared two atlases built from different sources; the badge makes each card taller, so the baseline now builds with the story and deletes `story` and `kind` from `map.json` (one existing line replaced by four). Both authorised by the supervisor.

Decisions: the count is a grey pill in the top bar, visible with no menu opened (`#legend` of a map of pieces lives in the closed More menu); the fade is `opacity: .15` by a `data-focus` on the canvas and `data-from`/`data-to` on the arrows, so it survives an arrow being redrawn; keyboard focus counts only if `:focus-visible` so a click does not leave the fade stuck; "Who writes and reads it" is not counted as depth.

Seen by eye (supervisor): the capture shows the pill "2 of 4 pieces have a diagram", the amber badge on `queue` and `worker`, and the other pieces and arrows faded around the piece pointed at.

Risks seen, no test: the fade after dragging a piece (`redrawEdgesOf`), on session maps and inside an open level is untested; a faded piece still takes hover and click; a type that gets a new diagram part must be added to the rule that decides which pieces record depth; real evals map: every service without a diagram will carry the amber badge until it has one.

## Story 13 (`--yolo`: test list pruned by the supervisor)

Commit `bceb165`. Skill and app; touches the live updater.

- [x] (1) A session map that names a `story` keeps it in `map.json`; the check asks nothing of its steps about `code`/`no_code` (nothing about `no_diagram` was already asked of a session map); the 12-step and condition-word rules still hold. Test: `test_a_session_map_keeps_its_story_in_map_json_…`.
- [x] (2) A session map with a story opens on it (replay, red step, click on a piece); one with no story opens on the atlas. Scenario: `sessionMapOpensOnItsStory`.
- [x] (3) `live.compact` keeps the walkthrough named by `story.flow` whole: it takes no place among the three newest, is never cut to six steps and never archived, even when named `sesion`. Test: `test_the_walkthrough_the_story_names_is_kept_whole_…` (3 rows).

Evidence: red seen by the supervisor (178 python tests, exactly the 4 expected failures; the scenario FAIL for the missing story; test files only additions); green run by the supervisor: unittest 178 OK, vitest 146, viewer-check 77 PASS and 0 FAIL, typecheck 48 as before; the three test files have the same `git hash-object` at red and green; `PYTHONHASHSEED` 1 and 2 give identical session `map.json`. Added lines: tests 68, code 28 (+ docs and instructions).

Decisions (all `--yolo`, written in the story file as r15-*): a session story is exempt from `code`/`no_code` because the run that fills a session map is told it cannot read the code; the viewer opens the story on `story` alone and `kind` stays as it is (the open review item BE4 closed by its recommendation, without touching existing maps); the story walkthrough takes no place among the three newest and beats the `sesion` rule; the examples do not change.

Not tested, verified by reading: the instructions of the updater changed in `skill/references/live-session.md` (a new `story` bullet that `_prompt` inlines) and in `src/pieces-note.ts` (one line). The real headless `claude -p` run was not exercised: nobody has seen it write a story. This is the most uncertain piece of the whole backlog; try it on a real session before trusting it.

Risks seen, no test: with the story open the header tools are hidden, including Changes, where the history of a session lives (one click through Atlas; open review item SP2); every step of a session story reads "no source" in amber because session steps have no code; `checkpoint.py` `_unexplained_findings` counts the story walkthrough among the three, so a nag may go quiet one walkthrough early; the test of criterion 1 is one sequential test, so a failure hides the assertions after it.

## Story 14 (`--yolo`: test list pruned by the supervisor)

Commit `42f1990`. Skill documentation and the scaffold.

- [x] (1) `pieces --new` writes a story to replace (a claim and the walkthrough `main-case`, a step along each arrow with a `no_code` placeholder) and the folder builds and passes `--check` as it is. Test: `test_starts_a_map_of_pieces_with_a_story_to_replace_…` (the existing test, now through `main`).
- [x] (2) The description names the three tasks within 1024 characters (810); SKILL.md is a router of 40 lines; every file it names exists and every file under `references/` is named. Test: `test_skill_doc.py`.
- [x] (3) `references/understand.md` opens with the claim, the scenario and the reader to settle with the person before drawing, then the steps in order up to the check. Verified by reading (supervisor read it whole: the three questions are step 1, the story rules, the type table and the optional diagrams match `pieces.md`).

Evidence: red seen by the supervisor (179 tests: 2 failures and 1 error, the expected ones); green run by the supervisor: unittest 179 OK, vitest 146, typecheck 48 as before, the two test files have the same `git hash-object` at red and green. The full viewer-check was not run: no app file changed. The moved text was proved by a script: 83 of 83 lines of the screens block verbatim in `screens.md`, 111 of 111 inline code spans and all 24 flags kept; four command lines of the old pieces section changed only by the path form.

Deviations: the test of the scaffold replaced three lines of the existing test (`scaffold(...)` → `main(["pieces", …, "--new"])`, and the refusal asserted as exit code 1); nothing else changed. `INSTALL.md` lines 60 and 86 were edited, outside the named files, because the move left them pointing at text that moved.

Decisions: the hook-install paragraph stays in the router, never in `live-session.md` or `pieces.md`, because `live.py` pastes both into the prompt of the updater.

Risks seen, no test: rules 1 and 2 of "Before touching the app" apply to screen maps but sit in the shared rules; `screens.md` still holds "link this session", which applies to any map; the story rules are described in prose in `pieces.md` and `understand.md` and in code in `check` (three places to keep equal); no real Claude session has followed the new router.

## Story 15 (`--yolo`: test list pruned by the supervisor)

Commit `3b0822d`. Skill and app.

- [x] (1) `flowmap.py journey <folder> --id --title --step SCREEN TEXT …` saves a walkthrough in `meta.walkthroughs` (each step after the first with `from`); the same id replaces it; an unknown screen, a step with no edge from the previous screen, an edge the wrong way, a repeated screen with no edge of its own and a map of pieces are refused naming the screen and `step N`, leaving the folder byte for byte the same. Test: `test_journey_saves_a_walkthrough_over_existing_edges_…`.
- [x] (2) Starting the tour shows each journey screen with its number (the first one for a screen visited twice), the current one lit, journey screens readable at 0.7 opacity, and no number when the tour ends. Scenario: `journeyNumbersTheScreensOfTheTour`.
- [x] (3) A screens map with no journey, or a pieces map with a tour, shows no number and no new button. Scenario: `journeyShowsNothingWithoutAJourney` (passes before the code: it is an absence guard that also checks the tour really ran).

Evidence: red seen by the supervisor (180 python tests, 1 failure; the numbers scenario FAIL for the missing badge; test files only additions); green run by the supervisor: unittest 180 OK, vitest 146, viewer-check 79 PASS and 0 FAIL, typecheck 48 as before; the two test files have the same `git hash-object` at red and green. Added lines: tests 132, code 65 (+ docs).

Decisions (r17-* in the story file): journey screens are drawn at 0.7 opacity during the tour, a small departure from "the tour does not change"; a map of pieces, or a screens map that also holds pieces, is refused because the next `pieces` build would erase the journey; at least one step is required; the command is `journey`, not `route`.

Deviation: the scenario fixture writes `meta.walkthroughs` directly instead of calling `journey`, because the test could not be edited in Phase 2 and had to fail for the missing badge, not the missing command. The shape the viewer reads is the literal of the CLI test, so a change in `journey` that the viewer cannot read would not be caught by a single test.

Seen by eye (supervisor): the capture of step 2 of a four-step journey shows the amber numbered circle on each journey screen, the current screen lit, a repeated screen keeping its first number, and the screen outside the journey faded.

Risks seen, no test: `rebuildMap` in the middle of a tour (a hidden flow revealed) clears the numbers until the next step, as it does today with the lit mark; the tour card keeps its words ("Open piece", "Step N of M") on a map of screens; a journey step that crosses flows does not light its arrow (existing behaviour: arrows between flows are drawn only for the open screen).

## Story 16 (`--yolo`: test list pruned by the supervisor)

Commit `0fb2fe9`. Skill and app.

- [x] (1) The check refuses, naming "walkthrough w step N": a `phase` that is not a non-empty text, a first step with no phase while a later step has one, and a phase name that returns after another began; a step with no phase continues the phase before. Only the story walkthrough is judged. Test: `test_refuses_a_story_phase_…` (6 refused rows, 4 passing rows, and the build copying `phase`).
- [x] (2) A story with phases shows a heading before the first step of each phase, a strip of one chip per phase between the replay controls and the list, and a chip click replays up to that phase's first step. Scenario: `storyGroupsItsStepsByPhase`.
- [x] (3) A story with no phases shows neither (asserted inside the same scenario, first on the unchanged example).

Evidence: red seen by the supervisor (181 python tests, exactly the 6 refusal rows failing; the scenario FAIL for the missing headings and strip); green run by the supervisor: unittest 181 OK, vitest 146, viewer-check 80 PASS and 0 FAIL, typecheck 48 as before; the two test files have the same `git hash-object` at red and green. Added lines: tests 89, code 35 (+1 doc row).

Deviation, checked in the diff: the shared helper `replayLook` of `tools/viewer-check.ts` changed one selector (`ol[data-steps] > li` became `… > li:not([data-phase])`) so the headings do not count as steps; nothing else of an existing line changed.

Decisions (r18-* in the story file): no frame around the pieces of a phase in the drawing (a piece can appear in two phases); the phase is a field of each step; a step with no phase continues the previous; a returning name is refused; `phase` is not in the instructions of the updater.

Seen by eye (supervisor): the capture of the phased evals story at 1440x900 shows the replay controls, under them the strip Setup, Run, Scoring, then the list with the muted headings SETUP, RUN, SCORING before steps 1, 3 and 6 and steps numbered 1 to 8; the replay stands at step 3 as the chip Run was clicked.

Risks seen, no test: with many phases the chips wrap and scroll away with the replay controls (the aside scrolls); `replayLook` and `replay` both encode the "not a heading" selector; the board's dashed frames around the pieces of a phase are not built.

## Story 18 (`--yolo`: test list pruned by the supervisor)

Commit `24228ae`. Skill and app.

- [x] (1) Every fixed heading, label and mark of a piece page is English (Facts, UML diagrams, Critical points, Decisions, Code, Connections, Questions answered here; Why, Rejected, Cost, Source, The document says otherwise, What contains it, severity; replaced by, confirmed, done, outdated, code not found, code changed), the three evidence words are the ones the viewer shows, and the zoom controls are English. Tests: nine existing tests updated to the English text plus Test B.
- [x] (2) A map built before the story, rebuilt, keeps what the author wrote exactly (Test B plants an old Spanish page, edits one anchored file, rebuilds, and checks 18 Spanish author strings, the byte-identical `pieces.json` and the titles, descriptions and view name in `map.json`).
- [x] (3) The app already used the same English evidence words; its marks for a finished item changed from "hecha"/"obsoleta"/"confirmada" to "done"/"outdated"/"confirmed". Severity shows as the data word on both.

Evidence: red seen by the supervisor (182 python tests: 6 failures and 3 errors, all from the Spanish text; the two viewer scenarios FAIL); green run by the supervisor: unittest 182 OK, vitest 146, viewer-check 80 PASS and 0 FAIL, typecheck 48 as before. Added lines: tests 80 (+38 words replaced), code 29 changed.

Deviation, authorised by the supervisor: Test B first expected on the page the note of a missing code anchor ("Lo que falta"), which the page never prints (existing behaviour); that one string was removed from its list.

Decisions (r19-* in the story file): the app's own marks changed to English; the zoom overlay is translated; the task-list text that `tasks.py` writes into a session page ("Tareas (N de M hechas)", "En curso:") is not changed because its title is a replacement key on old maps; the words of the change log (traza, pieza, tarjeta…) shown in the Changes sheet are not changed.

Seen by eye (supervisor): the capture of a rebuilt page shows all headings and labels in English, the author's content in its own words, and the same wording as the app's Critical sheet.

Risks seen, no test: the Changes sheet and the session task list still show Spanish words; the base piece `resumen` and its four section titles, `DEFAULT_VIEW = "Sistema"` and `Esta sesión` stay Spanish (content and view names); a page never prints the note of a missing code anchor.

## Acceptance: the real evals map rebuilt on a copy

Done by a separate agent on a copy in the scratchpad (`evals-rebuild`); the original folder in monobloco was not written (its git status is clean) and nothing was committed there.

- `--check` exits 0, the build succeeds (20 pieces, 23 arrows, 2 walkthroughs), `--lint` prints "no findings". 11 of the 17 pieces that record depth have a diagram; the six without one (sampler, entradas, optimizer, blind, monitoring, local) each give a specific, true `no_diagram` reason.
- Added from the code: a story of 11 steps in three phases (all 11 `code` anchors found by the check), a failing step with evidence `read`, a new arrow `bff → datalayer`, the gate `policy` as a `rule` with a 9-case decision table (every case `read`), 7 entities for `datalayer`, and 5 states with 7 transitions for `restate`.
- Seen by eye (supervisor, captures in the scratchpad `evals-shots/`): the app opens on the story; the claim, the phase chips, the numbered drawing, the red step 8 and the list read well; the atlas says "11 of 17 pieces have a diagram" and marks six cards "no diagram" in amber; pages of a service, a store, a rule and the states render.

What the real map taught about the tool (open problems, none fixed here):
1. The direction of a `read` arrow: the existing map draws reads as `reader → store`, so the store page says "Nobody reads it." although three pieces read it, while a story step through a read must follow the call direction. An author cannot satisfy both. This is the most serious one.
2. `rule` has no entry in `PIECE_TYPES` of the viewer: a rule card shows as "Service".
3. The states drawing is crowded at 7 transitions (labels on lines, loops hard to follow); states can only belong to a piece, not to an entity such as a run.
4. Two story steps on one arrow draw one line and their tags crowd (steps 3 and 11); a long id breaks mid-word in the story box ("DatasetDefiniti/on").
5. The "how sure" column of a decision table repeats the same words on every row; a table of 9 rows is long.
6. `--check` verifies the anchors only, not the claims of a step, the entities or the table rows.
7. Content of the existing map is now doubtful: the risk `metrica-muda` (evidence `verified`) says the dashboard never sees the metric but the score is stored and averaged; the `policy` summary says "evalsUse gate" but the code also checks retention and a time window; the `restate` summary says the BFF queues the run, but Restate is only used under a feature flag.

## Story 19 (`--yolo`: test list pruned by the supervisor)

Commit `c2e1363`. Skill only. Written after the acceptance rebuild, to close its most serious finding (the direction of a `read` arrow).

- [x] (1) "Who writes and reads it" lists as a reader the other end of every `read` arrow that touches the store, in either direction, with the label of the first arrow of each piece; the store is never its own reader.
- [x] (2) Writers and the "Nobody writes it." / "Nobody reads it." lines are as before.
Test: the existing data-store access test, extended (new piece `exporter` joined both ways, `dashboard → db`, a self-loop) and renamed.

Evidence: red seen by the supervisor (182 python tests, exactly 1 failure, for the right reason); green run by the supervisor: unittest 182 OK, vitest 146, viewer-check 80 PASS and 0 FAIL, typecheck 48 as before; the test file has the same `git hash-object` at red and green.

Deviation, on purpose: the `dashboard → db` read arrow was excluded by the old assertion and is now listed; its comment was reworded.

Risks seen, no test: a `read` arrow from the store to a note or an external system lists that piece as a reader too (as before); a `read` arrow in a map whose author meant the opposite direction (a write drawn as a read) will now show a reader that is really a writer: the author's data, not the page's.

## Story 20 (`--yolo`: test list pruned by the supervisor)

Commit `8691bcd`. App only. Found on the acceptance rebuild of the evals map, where a rule showed as "Service".

- [x] (1) In the atlas a `rule` piece has the tag "Rule" and a look of its own (a 4px double rose border, `#b5679c`, used by no other type and neither the amber of "missing" nor the red of "fails"); the other types keep their tag and look. Scenario: `atlasGivesARuleItsOwnCard` (reads the tags and the computed border of a rule, a service and a data store).

Evidence: red seen by the supervisor (the scenario FAIL: tag "Service", solid border, the colour of a service; viewer-check.ts +33/-0); green run by the supervisor: unittest 182 OK, vitest 146, viewer-check 81 PASS and 0 FAIL, typecheck 48 as before; same `git hash-object` of `tools/viewer-check.ts` at red and green. Added lines: test 33, code 2.

Seen by eye (supervisor): the capture of an atlas with one card of each type shows the rule as the only card with a thick rose double outline and the tag RULE; the others are unchanged.

Not done: story 21 (the "How sure" column of a decision table shown only where it says something) is written (`21-evidence-column-differs.md`) but not run; neither is the crowding of tags when two steps share one arrow, nor the long id that breaks mid-word. A highlighted rule loses the double look (the `.hl` rule sets 2px for every type).

## Story 21 (`--yolo`: test list pruned by the supervisor)

Commit `c7e9d6b`. Skill only. Found on the acceptance rebuild of the evals map, where nine rows repeated the same words.

- [x] (1) A decision table whose cases all carry the same evidence word shows no "How sure" column and says it once under the question ("All cases: …"; a table of one case counts as all cases agreeing); different words, or only some cases with evidence, keep the column as before; no evidence anywhere shows neither. Test: the decision-table test, extended (tables `sure` and `some`, and the helper `table_of` now returns the line).

Evidence: red seen by the supervisor (182 python tests, exactly 1 failure for the right reason; test_pieces +22/-7); green run by the supervisor: unittest 182 OK, vitest 146, viewer-check 81 PASS and 0 FAIL, typecheck 48 as before; same `git hash-object` of the test file at red and green. Added lines: test 22, code 6.

Risks seen, no test: a table where only some cases carry evidence and they agree keeps the column with a lone mark (the missing mark says something, r22-partial-shows); the new line is a plain paragraph with no style of its own; I did not look at it in a browser.

## Fixes from the `cc-review` of `dd0d4ef..42733b0` (`--yolo`, findings BE1, SP1, FE1, FE2)

Run on the findings the user handed over ("SI"): each has `Verify: test`, so each ran in the mode "reproduce a finding" (no test list to approve; the red had to show the finding). Executor: Sonnet. One at a time, because they share `viewer.html` and `viewer-check.ts`. Baseline before the first one: unittest 182 OK, vitest 146, viewer-check 81 PASS and 0 FAIL, typecheck 48 known errors (all in `tools/viewer-check.ts`), clean tree, fixed point `42733b0`.

- [x] **BE1**, commit `7cb98d6`. A step whose `code` file is not valid UTF-8 is reported as "not found" like a missing file; `check`, `problems()` and `build` no longer raise. One line in `_find_place` (`except (OSError, UnicodeDecodeError)`). Test: `test_a_step_whose_code_file_is_not_valid_utf8_…` in `test_pieces.py`. Red seen by me: the check said "pieces.json is malformed: UnicodeDecodeError" instead of the "not found" line. The second half of the test (the build returns 0) only runs after the first assertion holds, so I did not see it red. Test lines 14, code lines 1.
- [x] **SP1**, commit `e6a49a6`. The fade of pointing or focusing a piece runs only on a map of pieces: `focusedPiece` answers nothing when `PIECES` is false. Scenario `mapOfScreensDoesNotFadeWhatYouPointAt` (hover and keyboard focus). Red seen by me: `data-focus "a2"` and 3 faded elements on a map of screens; the existing atlas scenario kept passing. Test lines 21, code lines 1.
- [x] **FE1**, **FE2**, commit `43636ef` (done together, as the reviewer asked: the hidden atlas nodes were the only keyboard route to a page). While the story is open `#view`, `#ask` and `#runCard` are `inert`; the pieces of the drawing and the lines of the list are `role=button` with `tabindex=0` and answer Enter and Space; a visible `:focus-visible` outline in `--accent`. Scenarios `storyKeepsTheAtlasOutOfTheTabOrder` (also checks that the atlas is reachable again after leaving the story) and `storyPiecesAndStepsWorkFromTheKeyboard`. Red seen by me: the first Tab after the Story button landed on `#dockNew` under the overlay; Tab did not reach a piece or a step. Test lines 70, code lines 13: browser scenarios, each the only proof of its finding.

Evidence of the final state: viewer-check 84 PASS and 0 FAIL (81 + 3 new), unittest 183 OK, vitest 146, typecheck 48 as before, `git hash-object` of each test file equal at red and green, leftover scan clean, PYTHONHASHSEED 1 and 2 equal for the python change.

Pruned: nothing (one test per finding, two for FE1 and FE2 as the findings are two).

Decisions taken:
- Order BE1, SP1, FE1 and FE2, one executor each, no parallel run (shared files); chosen over `--w`.
- FE1 and FE2 in one run with two scenarios (the reviewer's request); the check that the atlas is reachable again lives inside the FE1 scenario.
- `#runCard` and `#ask` are made inert too (the executor's deviation): both sit under the story overlay, so only the invisible keyboard route is removed.
- A step line gets `role=button` (the reviewer's first option) and loses its list-item role; set aside: a button inside each line, which keeps the list semantics.

Deviation: one run of `npm test` gave a single failure that I did not capture; six reruns (three of them with Chromium running at the same time) gave 146 of 146. Not reproduced, so not confirmed as flaky either.

Risks seen, no test: the `inert` set is a fixed list of selectors, so a new fixed element added to the viewer later is tabbable under the story again; a step line with `role=button` has no list-item semantics for a screen reader; I did not look at the focus outline in a screenshot (the executor read its computed colour, `rgb(140,196,238)` = `--accent`).

Not done (the other findings of the review): BE2 (blank reasons pass the gate), BE3 (a drifted step anchor blocks the live updater), BE4 (`pieces` build drops a saved journey), FE3 (counter not announced), FE4 (the depth pill overlaps the header at 390 px), ST1 to ST5, SP2 to SP4; the decisions and questions ST6, SP5 and SP6 wait for the user.

## Next step

The four findings the user chose are closed. What is left is the user's: `/cc-review` again on `dd0d4ef..HEAD` if they want to confirm the fixes, the decisions ST6 (`story.flow`), SP5 and SP6, the live updater test with a real session, and the push or PR decision (SP4 proposes four stacked PRs and a new branch name). The two layout polishes and the other findings above have no story yet.

## Stories 22 to 29 (canvas round, `--yolo`: test lists pruned by the supervisor, not read by the user)

Built in this order: 22 (a piece takes the part of the system its view names), 23 (squares around the pieces of a part), 24 (the story as a mode of the atlas canvas), 25 (fold the story panel, follow the step, name the part on each line), 27 (the story drawn as its own diagram on the canvas, lanes by part), 28 (the page of a piece is a panel the reader resizes), 29 (drag pieces and parts, one Reset layout button, arrows routed by the faces that look at each other), 26 (icons by type, in the atlas card and in the box of the story). The supervisor ran the red check and the green check of each story himself (fingerprint of the test file before and after, full viewer-check, `npm test`, unittest, typecheck, leftover scan) and committed by explicit paths. Nothing was pushed or merged.

### Evidence at the last commit (`60ced64`)
- `node tools/viewer-check.ts`: 96 PASS, 0 FAIL (87 before this round).
- `npm test`: 146 passed. `python3 -m unittest discover -s skill/tests`: 185 OK.
- `npm run typecheck`: 48 errors, the same known ones, all in `tools/viewer-check.ts`.
- Looked at in a real browser (Playwright) on the evals map rebuilt in a scratch copy: the story at the fit zoom, at a step (100%), after dragging a box, and the icons. The design board (`ui/boards/CanvasLevels.html`) was checked with the contrast and target-size script in each state: no failures.

### Decisions taken (each is in its story file under Decisions)
- 25/27: one canvas means one surface, not the atlas cards faded; the story keeps its own drawing and the atlas is hidden with `visibility:hidden` (user, 3 Dec 2026).
- 27: lanes only when the pieces of the story are in two or more parts; pressing Atlas fits the atlas back; no relayout on resize; animations are SVG (SMIL) because the replay scenarios wait for CSS animations to finish.
- 27: roomier sizes after the user's "muy compacto y estrecho": boxes 230x80, lanes 400 apart, rows 180 apart, tags up to 330 px.
- 28: below 900 px the panel takes the whole window and has no handle; in the story the box of the piece stays in view.
- 29: positions of the story are kept in memory, not saved; Reset layout acts at once with no confirm (also in the atlas, where it removes the saved layout); one case of `storyArrowsFaceTheBoxTheyLinkTo` was impossible and was changed by the supervisor.
- 26: the story boxes carry the icon too; `diagram` and `screen` get none; an unknown type falls back to the service icon (code decision, no test: the skill rejects other types).

### Risks seen, no test
- The session map (five arrows between the same two rows) stacks its tags and the arrows cross; fitted to a whole story the drawing is about 50%, so the text is small until a step is chosen.
- Dragging a lane by its top strip can be blocked where an arrow tag sits on the strip; the strip can be grabbed elsewhere.
- Where "Reset layout" sits above the hint line is not tested (the hint is hidden under 1480 px).
- Tests larger than the code in stories 26, 28 and 29 (browser scenarios with several assertions each).

### Not verified
- The live updater with a real `claude -p` (only simulated), a screen reader, touch and mobile widths below 900 px beyond the panel scenario.
- The original maps in monobloco (`evals-framework/flow-map`, `flow-map/emr-visor`) were never written; the rebuilt evals map lives in a scratch copy.
- Nothing is pushed. 181 local commits ahead of `origin/main` (no upstream is set for the branch `feat/link-session-from-app`); the earlier review suggested four stacked PRs and renaming the branch.

### Refactor suggestions (reported by the executors, not done)
- A `kindOf(type)` helper for the three copies of the type fallback; `visibleW` as a small `panelOnTheCanvas()`; one shared constant for the 24 px panel margin.
- `viewer.html` (about 3,300 lines) and `tools/viewer-check.ts` (about 4,900) keep growing; `story-reader.html` mixes layout, drawing and replay.
- `moved` (story) and `custom` (atlas) are two maps of positions with the same shape.

### Story 30 (added after the user saw the story at 46%: "se ve muy apiñado")
A story with one part and many layers is split into columns: the fewest columns whose fit zoom reaches 60% at the size known when the story opens (`097b8f1`). On the evals map it now opens at 62% in two columns (it was 46% in one). Stories with lanes, or that already fit, are drawn as before. Evidence: `node tools/viewer-check.ts` 98 PASS, `npm test` 146, unittest 185, typecheck 48 known. Risk seen, no test: an arrow from the end of a column to the top of the next can cross boxes (step 10 on the evals map); `decisions.json` of the folder has no entry for r31.

### Next step
Open questions for the user: a part legend that dims the other parts (in the design board, in no story yet), whether to push and how to split the PRs, whether to publish the design page as a private artifact, and restarting the viewer on port 9999 (it still runs code from 24 Nov).
