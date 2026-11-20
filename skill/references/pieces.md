# pieces.json

The source of a map of pieces. `flowmap.py pieces <folder>` builds `map.json` from it; `pieces.lock.json` (written by the build) keeps the accepted code and the change log.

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
    "tags": ["security"], "highlight": true
  }],
  "edges": [{"from": "t5-agent", "to": "t6-gate", "label": "asks for a tool", "kind": "call", "highlight": true}],
  "walkthroughs": [{"id": "turn", "title": "One turn", "steps": [
    {"piece": "t6-gate", "from": "t5-agent", "title": "6 · Asks for a tool", "note": "Short.", "event": "TOOL_CALL_START", "screen": "r4-steps"}]}],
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
| `walkthroughs[].steps[].from` | needs an arrow `from` → `piece` |

The build writes nothing when a reference does not resolve. It records each added, removed or changed piece, arrow, card, risk, decision and term; the app shows them in the Changes view.
