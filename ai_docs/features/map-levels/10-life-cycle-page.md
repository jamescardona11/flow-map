# 10: The page of a piece with a life cycle

## Story
As a reader of a system map, I want the page of a piece with a life cycle to show the states it goes through, so that I know what can happen to it and when.

Requires: #6
UI: decided → `ui/boards/MapLevels.html`, state `pieza-estados`: the states drawing. Marking a state as deduced follows the amber rule of #7.

## Acceptance criteria
- [ ] Given a piece whose source lists its states and the transitions between them (each transition with the state it leaves, the state it reaches and what triggers it), when its page is built, then it has a section "States" with one box for each state and one arrow for each transition, each arrow with its trigger.
- [ ] Given the same source built twice, or a piece that lists no states, when its page is built, then the drawing is the same each time and a piece with no states has no "States" section.
- [ ] Given a source whose states or transitions are malformed (a state with no name, two states with the same name, a transition that names a state that does not exist, a transition with no trigger), when the author runs the check, then it is refused with a message that names the piece and what is wrong.

## Plan
- Skill only; the page is a static document. A piece of any type can list `states` (a list of names) and `transitions` (a list of `{from, to, on}`); the first state in the list is where the life cycle starts.
- The drawing is made by code from the lists: states in layers by the longest chain of transitions that reaches them (a transition that closes a loop does not count), in the order of the list inside a layer, arrows with the trigger as their text, the same rules as the sequence: nothing placed by hand, nothing random, every text escaped.
- A piece with a life cycle is optional: it is not a required part of any type, so it adds no line to the list of parts of #7.
- A loop (a transition to a state already reached, or to itself) is drawn.
- Reuse the zoom and the small drawing helpers the page already has.

## Out of scope
- Reading states from code; guards, actions or nested states.
- Colouring the failing states; marking a state as deduced beyond the `deduced` list of #7.
- Requiring a life cycle of any type; the story view and the atlas.
- Session maps and the live updater (#13).

## Suggestions (your call)
- If the layout of states ends up like the layout of the story view (layers by longest chain), the rule is the same; keep the two written alike so they can be joined later.

## Decisions
- r12-lists: the author lists `states` and `transitions` on the piece (assumption: a life cycle cannot be deduced from arrows).
- r12-optional: not a required part of any type (assumption: most pieces have none; a required part would put "missing" on every page).
- r12-start: the first state is the start (assumption: simplest, no extra field).
- r12-layers: layers by longest chain, loops drawn but not counted (assumption: same idea as the story view).
- r12-names: a state is named by a unique text; a transition names states by that text (assumption: simplest key).
- r12-readable-by-eye: the tests check boxes, arrows, triggers, layers, that boxes do not overlap and that an arrow starts and ends on the edges of its boxes; that no line crosses a box or another line is judged by looking at the drawing, not asserted (assumption: not in the criteria, and asserting it forces a much costlier router).
- r12-blank-name: a name of only spaces is no name; upper and lower case are different states (assumption: simplest).
- r12-not-refused: unreachable states, repeated transitions and big drawings are not refused (assumption: not asked).
