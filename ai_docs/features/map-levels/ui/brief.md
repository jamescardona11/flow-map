# Brief: levels of a map

Input: a conversation about Flow Map's three uses (understand a system or flow, capture an app, follow a live Claude
session) and the complaint that a map of pieces is generic and shallow. The reference the user liked is a Domain
Storytelling sketch (numbered sentences, one colour for where it fails, notes with evidence, groups by phase).

## Inventory (what exists today, observed in the viewer and the evals map)

1. A map of pieces: 19 cards, 22 labelled arrows, all the same weight. No diagram on any piece.
2. The page of a piece: text sections, facts, code anchors. `uml` and `opens` exist and are optional.
3. A map of screens: captures in flows, arrows with the action, dotted unexplored branches.
4. A live session map: a map of pieces filled from the transcript.

## Tasks

1. Open a map and know in ten seconds what it claims and where the flow breaks.
2. Follow a flow step by step, in order, without reading 22 arrows at once.
3. Open one piece and see how it works inside, with the diagram that fits what it is.
4. See at a glance which pieces still lack depth.
5. Read a captured app or a session with the same parts, without learning a second tool.

## Criteria (fixed before designing)

| Criterion | Weight | 5 | 1 |
|---|---|---|---|
| Clear at a glance | 30 | One claim, one path, one colour with one meaning | An inventory with equal weights |
| Depth on demand | 30 | Every piece opens a diagram chosen by its type | Text only, or diagrams on the canvas |
| Honest about what is not checked | 20 | Deduced and missing are marked where they appear | Looks finished when it is not |
| Shared parts across the three modes | 20 | Session and system use the same story part | Three separate looks |

## Data

Content is the evals framework as written in its map of pieces (names, edges, walkthrough steps, risks). The run
states and the relations of the data model are deduced, and the board marks them so. The "Tienda" app is invented.
No real person's data is in the input, so there is nothing to forbid.

## Round 2 (3 Dec 2026): feedback on the built app

The reader saw the story built as a mode of the atlas canvas (story 24) and said: "esta forma me gustaba, las líneas y
conexiones y cómo se presenta, lo único es que debería estar SOBRE el canvas". They also asked how to tell which part of
the system each piece belongs to, said the atlas cards were "los mismos componentes de antes" with some pieces unreadable,
and that the panel of the page of a piece bothers them. Board: `boards/CanvasLevels.html`. Stories 27 and 28 build it.
