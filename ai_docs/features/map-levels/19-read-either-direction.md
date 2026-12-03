# 19: The page of a data store counts a reader whichever way its arrow points

## Story
As a reader of a system map, I want the page of a data store to list the pieces that read it whichever way the author drew the arrow, so that a store that three pieces read does not say nobody reads it.

Requires: #9
UI: none.

## Acceptance criteria
- [ ] Given a data store and arrows of kind `read` between it and other pieces, when its page is built, then "Who writes and reads it" lists as a reader the other end of each such arrow, both when the arrow goes from the store to the reader and when it goes from the reader to the store, each with the label of its arrow; a piece joined by both directions is listed once.
- [ ] Given a data store with arrows of kind `write`, or a store nobody reads or writes, when its page is built, then the writers and the "Nobody writes it." / "Nobody reads it." lines are as before.

## Plan
- Skill only. `data_access` in `pieces.py` takes the readers from the `read` arrows that touch the store in either direction (the other end of the arrow is the reader). Writers stay the `from` of a `write` arrow into the store.
- The reference `pieces.md` says both directions are read.
- No change to arrows, to the story rules or to the viewer.

## Out of scope
- Arrows of kind `write` drawn out of the store, or a `call`/`event` arrow to a store.
- Changing the direction a `read` arrow is drawn in the viewer.
- Rewriting existing maps.

## Suggestions (your call)
- If a piece has a `read` arrow in both directions, list it once with the label of the first arrow, in the order of the arrows.

## Decisions
- r20-either-direction: a `read` arrow touching the store makes its other end a reader (supervisor, `--yolo`; the real evals map draws reads as reader → store while the story rule needs the call direction, so the page must accept both; set aside: forcing one direction on every map).
- r20-once: a piece joined by two `read` arrows, in either direction, is listed once, with the label of the first (assumption: one line per piece).
- r20-write-unchanged: writers are unchanged (assumption: nothing reported against them).
