# 22: A piece moves to the part of the system its source names

## Story
As the author of a system map, I want the part of the system I name for a piece to apply when I rebuild, and a map that puts every piece in one part to be flagged, so that a reader can tell which part of the system each piece belongs to.

Requires: #1
UI: none new; the drawing of a part is story 23.

## Acceptance criteria
- [ ] Given a map already built whose source changes the `view` of a piece (the part of the system it belongs to), when the author rebuilds, then the piece is in the new part (`screens[].flow` of `map.json` is the flow of that part), a part with no piece left is not kept, and the Changes list records the move as a change of the piece.
- [ ] Given a source of a system map with more than eight pieces (notes not counted) that all name the same part (the default included), when the author runs `--lint`, then it reports that one part holds every piece and says to group them by part of the system; a source with two or more parts, a source with eight pieces or fewer, and a session map get no such line.

## Plan
- Skill only. Today `build` gives a piece its flow only when the piece is new (`flowmap.add`); a piece already in the map keeps the flow it had when `view` changes. For a piece already in the map, set its flow from its `view`, creating the flow the way `flowmap.add` does when the part is new, and record the move.
- `--lint` gets one more line next to the others (stale, undated, repeated, loose, over-connected).
- The recipe `skill/references/understand.md` already says to name the claim and the scenario; the supervisor adds one sentence there about naming the parts of the system (a doc line, no test).

## Out of scope
- Drawing the parts (story 23), nested parts, choosing the colours of the parts.
- Moving a piece to a part that is the inside of another piece (`opens`).
- Changing the page of a piece.

## Decisions
- r23-view-is-the-part: a part of the system is the `view` of the piece; no new field (supervisor, `--yolo`; the viewer already draws a flow per view; set aside: a new `part` key, which would have two names for one thing).
- r23-eight: the lint line starts above eight pieces that are not notes (assumption: a map that small is read at a glance; the real maps of evals and EMR have 14 to 20).
- r23-lint-not-check: the "one part" line is a lint finding, not a refusal (assumption: a source with one part is valid, only weak, as with the other lint lines).
