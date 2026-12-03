# pieces.json

The source of a map of pieces. `flowmap.py pieces <folder>` builds `map.json` from it; `pieces.lock.json` (written by the build) keeps the accepted code, the last built source and the change log (see `schema.md`).

```json
{
  "title": "Assistant: architecture",
  "repo": "/absolute/path/to/the/code",
  "nodes": [{
    "id": "t6-gate", "view": "One turn", "type": "service",
    "title": "ToolGate", "lines": ["checks every call", "11 tools, no scope"],
    "summary": "One or two sentences: what it is and what it does.",
    "facts": [{"k": "Tools", "v": "11, with a cap per turn"}],
    "code": [{"path": "src/run/gate.py", "pattern": "^CALLS_PER_RUN", "note": "the caps", "lines": 14}],
    "media": [{"kind": "screen", "ref": "r4-steps"}, {"kind": "diagram", "ref": "u1-sequence"}],
    "tags": ["security"], "highlight": true, "opens": "Inside the gate",
    "uml": [{"title": "One call through the gate", "kind": "sequence", "file": "uml/gate-call.svg", "caption": "Who asks whom, in order."}]
  }],
  "edges": [{"from": "t5-agent", "to": "t6-gate", "label": "asks for a tool", "kind": "call", "highlight": true}],
  "walkthroughs": [{"id": "turn", "title": "One turn", "steps": [
    {"piece": "t6-gate", "from": "t5-agent", "title": "6 · Asks for a tool", "note": "Short.", "event": "TOOL_CALL_START", "screen": "r4-steps"}]}],
  "story": {"flow": "turn", "claim": "What this map asserts, in one sentence."},
  "traces": [{"id": "real-turn", "title": "One real turn", "file": "traces/turn.json", "rules": [
    {"match": "^TOOL_CALL_START$", "piece": "t6-gate", "from": "t5-agent", "title": "Asks for a tool", "note": "Short."}]}],
  "cards": [{"id": "scope", "q": "Can the model choose the scope?", "a": "No.", "piece": "t6-gate", "screen": "r4-steps"}],
  "risks": [{"id": "open-filter", "title": "The filter lets text through when it cannot run", "severity": "high",
    "why": "Why it matters.", "mitigation": "What contains it.", "nodes": ["t4-filter"], "evidence": "verified", "decision": "turn-in-bff"}],
  "decisions": [{"id": "turn-in-bff", "title": "The turn runs in the BFF", "why": "…", "rejected": "…", "cost": "…",
    "source": "ADR 0001", "doc": "What the document says, when the code does otherwise.", "nodes": ["s3-bff"], "evidence": "verified"}],
  "glossary": [{"id": "turn", "term": "turn", "def": "One question and all the agent does to answer it."}]
}
```

| Field | Values |
|---|---|
| `nodes[].type` | `service`, `database`, `external`, `actor`, `note` |
| `nodes[].lines` | at most 2, shown on the card |
| `nodes[].view` | the flow of the map the piece is drawn in |
| `edges[].kind` | `call`, `write`, `read`, `event`, `ref` |
| `media[].kind` | `screen` (opens as a flow map under the piece) or `diagram` (opens inside the card); `ref` is a screen of the map |
| `risks[].severity` | `high`, `medium`, `low` |
| `evidence` | `verified`, `read`, `deduced` |
| `status` on a node, risk or decision | `active` (the default when absent): true and open. `done`: finished; it stays visible, marked «hecha» and struck through. `outdated`: no longer true; it stays visible, marked «obsoleta» and dimmed, until it is removed. A decision also takes `replaced` with `replaced_by` (another decision): it stays on the map, marked as replaced. Any other value is refused. The page of a piece shows the marks on its risks and decisions |
| `confirmed` on a node, risk or decision | the date `YYYY-MM-DD` on which the item was last created, changed or re-confirmed. It must be a real date and not in the future, or the build refuses it. A risk or decision that has one shows «confirmada YYYY-MM-DD» on the page. A date is the only record of age: there is no `stale` status. A stale item is an active one whose `confirmed` is old, worked out when the map is read, never stored |
| `pinned` on any item | `true`: the live updater of a session map never changes or removes it |
| `walkthroughs[].steps[].from` | needs an arrow `from` → `piece` |
| `walkthroughs[].steps[].fails` | `{note, evidence}`: the step is where the flow fails. `note` says what shows the failure and `evidence` (`verified`, `read` or `deduced`) how sure that is. The story view paints the step red and shows the note, with the sureness in the words of the map, under its line in the list. The build refuses a `fails` without a note or with another `evidence`, naming the walkthrough and the step. A step without `fails` is not red |
| `walkthroughs[].steps[].travels` | a short text: what goes along the arrow of the step (`"run id"`). The story view shows it on the tag of the arrow, set apart from the title, and on the line of the step in the list. A step that says nothing travels shows nothing. The build refuses a `travels` that is not a non-empty text, naming the walkthrough and the step |
| `walkthroughs[].steps[].code` | one object `{path, pattern, note?, lines?}`, the same shape as an entry of the `code` of a piece: where the step comes from in the code. The story view shows `path · pattern` as code under the line of the step in the list; a step with no `code` shows «no source» in amber (it is shown, not refused). The build refuses a `code` with no `path` or `pattern`, or with a pattern that is not a regular expression, naming the walkthrough and the step. When the map says its `repo`, `--check` also fails for a step whose file or pattern is not found there, with a message that names the step; the build still works and prints the same line, as it does for the code of a piece that is not found. With no `repo` nothing is looked for. The code of a step is not kept in `pieces.lock.json` |
| `walkthroughs[].steps[].no_code` | a short text: why the step has no `code` (`"A person does it by hand."`). It is a non-empty text on every flow, or the build refuses it, naming the walkthrough and the step. The story view still reads «no source» for the step: it does not show the reason |
| `story` | the flow the map opens on: `flow` is the `id` of one of `walkthroughs` (a trace is refused) and `claim` is the sentence the story proves, shown as its title. The build refuses an unknown flow or a missing claim. The app lays the story out from the steps alone: a step with a `from` is an arrow numbered by its position, a step without one puts its number on its piece. A leading `N · ` in a step title is not shown again. A source with no `story` builds a map that opens on the atlas, as before. The check judges the flow named as the story, and no other flow, trace or map with no story, and it refuses (so the build writes nothing) a story that: has more than 12 steps (the message says how many it has and that 12 is the most); has a step whose `title` holds a condition, as a whole word in any case: `if`, `unless`, `otherwise`, `else`, `si`, `a menos que`, `en caso de` (the message names the step and the word: a story tells one case with no branches; the `note` is not judged); or has a step with neither `code` nor `no_code` (the message names the step) |
| `nodes[].opens` | another view of the map: the inside of this piece. The view is hidden until the piece is opened |
| the Sequence of a page | a piece that some steps of the story name with an arrow (`from` set, and `from` not the piece itself) has a section «Sequence» on its page, generated by the build from the steps of the flow named by `story`: one column for the piece, then one for each piece it talks to (in the order the steps first name them), and one numbered arrow for each such step, in the order of the story, numbered as in the story and carrying the title of the step without its «N · ». Whatever the type of the piece. It is placed before «Diagramas UML» and is enlarged by a click like them, but it is never written to a file and never changes `nodes[].uml`. A piece no step names with an arrow, a map with no `story` and a session map have no section; the steps of any other walkthrough or trace are not used. The same source gives the same drawing |
| «What this page has» | the page of a piece of a system map has this section right under its summary: one line for each part its `type` must have, in this order, saying `present`, `missing` or `deduced, not checked`; the last two are in amber and a present one is not. The table is `TYPES` in `pieces.py`, the only place that knows what a type needs. `service`: summary, facts, code, sequence. `database`: summary, facts (shown as «what it stores»), code. `external`: summary, facts. `actor`: summary, sequence. `note`: summary. A part is present when the source gives it: a non-empty `summary`, `facts` or `code` (anchors; whether they are found is shown in «Código»), and for `sequence` a story step that names the piece with an arrow. A map with no `story` asks no piece for a sequence, and a session map has no section. A missing part is shown, never refused, except a missing `sequence` on a map with a story (see `nodes[].no_diagram`) |
| `nodes[].deduced` | a list of the parts of the piece that were deduced and not read from the code (`["facts"]`). Its line in «What this page has» reads `deduced, not checked` in amber and the part stays on the page; a part that is also missing reads `missing`. Each must be a part its type needs (`summary`, `facts`, `code`, `sequence`); the build refuses a name that is not a part (`stores` is not: a data store's facts are what it stores), a part its type does not need, or a value that is not a list of texts, naming the piece and the part. It is checked against the table of the type only: a map with no story accepts `sequence` |
| `nodes[].no_diagram` | a short text: why the piece has no diagram (`"Only the nightly job starts it, no story step involves it."`). On a map with a story, the check refuses (so the build writes nothing) a piece whose type needs a `sequence` (`TYPES`: today `service` and `actor`) when no step of the flow named by `story` names it with an arrow, unless the piece has this field; the message names the piece and says it has no sequence. Only the story flow is read (not another walkthrough or a trace); a step with no `from`, or whose `from` is its own piece, is not an arrow. A map with no `story`, a session map and a piece of a type with no `sequence` part are not judged, and there the field is allowed and ignored. The field must be a non-empty text on every map, or the check refuses it naming the piece and the field. The page does not show the reason |
| `nodes[].uml` | UML diagrams of the piece, shown inline on its page under «Diagramas UML». Each is `{title, kind, file, caption?}`; `file` is an `.svg` inside the map folder with no script. Write the diagram as Mermaid and render it with `tools/render-uml.ts` of the Flow Map app (`MERMAID_JS=<mermaid.min.js> node tools/render-uml.ts <dir of .mmd> <map>/uml`). A click on a diagram opens it enlarged over the page, fitted to the window, with buttons to zoom in, zoom out and reset; Escape, the close button or a click outside the diagram closes it. The build refuses a missing, unsafe or non-svg file |
| `nodes[].sections` | headed lists of text on the page of the piece, above its connections, in the given order. Each is `{title, items: [text, ...]}`. A session map keeps four on the node `session`, and the program adds the task list of the session as a fifth («Tareas (…)»). The build refuses a section without a title or with items that are not texts |
| `nodes[].tags` | free words; a click on one in the app shows only the pieces that carry it |
| `traces[].file` | in the map folder: a list of `{"at": ms, "name", "data"}`, one per captured event, from real or seeded traffic (never patient data) |
| `traces[].rules` | `match` is a regular expression on the event `name`. The first rule that matches makes a step (`piece`, `from`, `title`, `note`); an event with no rule is left out |

A trace becomes one more walkthrough. Each step shows the captured message and its time since the first step, so the walkthrough is made again from a new capture and not rewritten by hand. The rules say which piece handled an event: that part is the author's reading of the code, and the capture cannot prove it.

On a live session map the program keeps `confirmed` and the end of life of an item (the run does not need to): after each accepted update an item that is new or changed gets today's date, and a `done` or `outdated` decision or risk whose `confirmed` is more than 14 days old goes to `pieces.archive.json`, unless it is pinned or another decision points to it with `replaced_by`. A node is never archived. On any other map the author writes `confirmed`.

`flowmap.py pieces <folder> --check` only checks `pieces.json` (exit 1 if there are problems). `flowmap.py pieces <folder> --lint` writes nothing and always exits 0: it lists the stale (an active item confirmed more than 30 days ago), undated, duplicate (same title, among active items) and orphan (no edge; a `note`, `session` and `resumen` are not orphans) items, a hub (one piece on 80% or more of at least 5 edges), and, on a live session map only, long, untagged and drifting items and an `unexplained` thread (6 or more active pieces that share a subject and that no walkthrough step names; one line for the largest).

The build writes nothing when a reference does not resolve. It records each added, removed or changed piece, arrow, card, risk, decision and term; the app shows them in the Changes view.
