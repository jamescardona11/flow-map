# 21: The decision table shows "How sure" only where it says something

## Story
As a reader of a decision table, I want the evidence column to appear only when the rows differ in how sure they are, so that I do not read the same words on every row.

Requires: #11
UI: none.

## Acceptance criteria
- [ ] Given a decision table whose cases all carry the same evidence, when the page is built, then there is no evidence column, and the page says once, under the question, how sure the table is ("All cases: read earlier, not checked again").
- [ ] Given a decision table whose cases carry different evidence, or only some carry it, when the page is built, then the evidence column is shown as today; and a table whose cases carry none shows neither the column nor the line.

## Plan
- Skill only. In `decision_table` in `pieces.py`: if every case has the same evidence word, write that word once in the line under the question and leave out the column; otherwise as today.
- The test of #11 changes where it asserts the column.

## Out of scope
- The data of the table, the checklist line of the page, and the viewer.

## Decisions
- r22-one-line: when all cases agree, one line under the question says it (supervisor, `--yolo`; found on the real evals map, where nine rows repeated the same words; set aside: hiding the evidence).
- r22-partial-shows: if only some cases carry evidence, the column stays (assumption: a missing mark among marked rows says something).
- r22-markup: the line is `<p data-all-evidence='true'>All cases: <the evidence words of the page></p>` between the question and the table (supervisor, `--yolo`, accepting the executor's proposal).
- r22-one-case: a table of one case with evidence counts as "all cases agree": it shows the line and no column (supervisor, `--yolo`).
