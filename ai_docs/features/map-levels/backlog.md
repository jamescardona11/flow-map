## Context
Flow Map maps are read at three depths instead of as an inventory: the story of a flow (level 0), the atlas of what exists (level 1) and the page of a piece with the diagram that fits its type (level 2). For people who want to understand a system, a captured app or a Claude session. The design preview is in `ui/`.
Stack: existing project (the Flow Map app in TypeScript, the `flow-map` skill in Python; they share only the map folder, ADR 0001).
Expensive decisions: the contract of the map folder changes (a map says its kind: screens, system or session). Maps written before the change keep opening.

Rules every story follows: no diagram is placed by hand, the same data gives the same drawing; the type of a piece fixes its diagram; red means "fails here" and nothing else.

Done for the whole backlog: the evals map (monobloco, `ai_docs/features/evals-framework/flow-map`) is rebuilt with a story, pages and depth, and passes the check.

## Backlog
1. As a reader of a system map, I want to open the map on the numbered story of one flow, laid out by the app, so that I know in what order things happen without reading every arrow.
2. As a reader of a system map, I want to replay the story one step at a time, so that I can follow it at my own pace. Requires: #1
3. As a reader of a system map, I want the steps where the flow fails marked in one colour, each with a note saying what shows it, so that I see where it breaks and how sure that is. Requires: #1
4. As a reader of a system map, I want each step to say what travels and where it comes from in the code, so that I can check a step instead of trusting it. Requires: #1
5. As an author of a map, I want the check to reject a story that is too long, has a condition in a verb or has a step with no source, so that every story stays readable and checkable. Requires: #4
6. As a reader of a system map, I want to open a piece from the story and see the sequence of its main operation, drawn from the story, so that I understand how that piece works inside. Requires: #1
7. As a reader of a system map, I want the page of a piece to list what it must have and to mark what is missing or only deduced, so that I know how far to trust it. Requires: #6
8. As an author of a map, I want the check to fail when a piece lacks its diagram and gives no reason, so that no map is delivered without depth. Requires: #7
9. As a reader of a system map, I want the page of a data store to show what it stores and who writes and reads it, so that I understand the data without opening the code. Requires: #6
10. As a reader of a system map, I want the page of a piece with a life cycle to show the states it goes through, so that I know what can happen to it and when. Requires: #6
11. As a reader of a system map, I want the page of a rule to show its decision table, so that I see what it decides in each case. Requires: #6
12. As a reader of a system map, I want the atlas to show only the arrows of the piece I choose and how many pieces have depth, so that I find my way without a tangle. Requires: #7
13. As a person following a Claude session, I want the session map to open on the story of what happened, so that I follow a session the same way I read a system. Requires: #1
14. As a person asking Claude for a map, I want Claude to settle the claim, the scenario and the reader before it draws, so that the map answers my question instead of listing everything. Requires: #1
15. As a person who captured an app, I want to mark a numbered route through its screens, so that I can show one journey on top of everything that exists. Requires: #1
16. As a reader of a system map, I want the steps of a story grouped by phase, so that I see the stages of the flow before its steps. Requires: #1
17. As a reader of a system map, I want a story with many pieces side by side to fit beside its list of steps, so that I see the whole flow without scrolling sideways. Requires: #1
18. As a reader of a system map, I want the fixed titles of a page of a piece to be in English like the rest of the product, so that a page does not mix two languages. Requires: #14
19. As a reader of a system map, I want the page of a data store to list the pieces that read it whichever way the author drew the arrow, so that a store that three pieces read does not say nobody reads it. Requires: #9
20. As a reader of a system map, I want a piece of type rule to look like a rule in the atlas, so that I tell a business rule from a service at a glance. Requires: #11
21. As a reader of a system map, I want the "How sure" column of a decision table shown only where it says something, so that nine rows do not repeat the same word. Requires: #11
22. As the author of a system map, I want the part of the system I name for a piece to apply when I rebuild, and a map that puts every piece in one part to be flagged, so that a reader can tell which part of the system each piece belongs to. Requires: #1
23. As a reader of a system map, I want each part of the system drawn as a square around its pieces, so that I see at a glance which piece belongs to which part. Requires: #22
24. As a reader of a system map, I want the story to play on the same canvas as the atlas, so that I keep the pan, the zoom and every tool of the map while I follow one flow. Requires: #23
25. As a reader of a system map, I want to fold the panel of the story and have the canvas move to the step I am on, so that I see the whole map or the step without moving anything by hand. Requires: #24
26. As a reader of a system map, I want each piece to carry an icon of its type, so that I tell a person, a service, a store, an outside system, a note and a rule apart without reading the tag. Requires: #20
27. As a reader of a system map, I want the story drawn as a clean diagram on the infinite canvas, with each part of the system as a lane, so that I follow one flow, see which part each piece belongs to, and still pan and zoom like in the atlas. Requires: #24, #25
28. As a reader of a system map, I want to resize the panel with the page of a piece, so that it does not hide the map while I read it. Requires: #6
29. The pieces of the story can be dragged and one button puts everything back (Requires: #27)
30. A story with one part fills the canvas instead of a narrow column (Requires: #27)
31. The story of a map can also be read as a condensed story, a Domain Storytelling sketch in a tab of its own (Requires: #24)
