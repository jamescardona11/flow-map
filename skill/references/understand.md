# Understand a system: a map of pieces

A map of pieces explains a system instead of an app: its boxes are **pieces** (a service, a store, a client), not screens. Use it when the person wants to understand an architecture or a complex flow, prepare to be asked about it, or see how real screens relate to the code behind them. The rules of `SKILL.md` ("Before touching the app") apply: scope, forbidden actions, test data. In the examples, `flowmap.py` is `python3 ~/.claude/skills/flow-map/scripts/flowmap.py`.

**Never edit `map.json` for a map of pieces.** Write `pieces.json` in the map folder and build. The shapes of every field and what the build refuses: `pieces.md`.

## 1. Settle three things with the person, before you draw

Do this before you read the code in depth and before you write `pieces.json`. Ask, and wait for the answers; if the person does not know, propose one and get a yes. A map that lists everything proves nothing; these three answers decide what goes in.

1. **The claim.** The one sentence the map proves ("The turn runs in the BFF, so a slow store blocks the user."). It becomes `story.claim`, the title of the story.
2. **The scenario.** The one case that proves it, from start to end, with no branches ("A user asks a question and the answer is saved."). It becomes the walkthrough that `story.flow` names.
3. **The reader.** Who will read the map, and what they must be able to explain afterwards ("A new engineer, who must be able to say where a request can be lost."). It decides the depth: which pieces to draw, which to leave out, how much code to anchor.

Write the three answers down in one place the person can see (the reply, or the `claim` and the `summary` of the first piece) and come back to them in step 7: a piece, a risk or a card that serves none of them is left out.

## 2. Start the folder

```bash
python3 ~/.claude/skills/flow-map/scripts/flowmap.py pieces <folder> --new "<title>" --repo <path to the code>
```

It creates the folder and a `pieces.json` that already builds and passes `--check`: three example pieces (a client, a service, a store), two arrows, a `story` with a placeholder claim and one walkthrough (`main-case`) with a step along each arrow. Replace all of it. Then read before you write: the entry points, the README, any ADR, and one request followed from the edge to the store.

## 3. Write the story

The story is the map's first screen: the flow the map opens on. Fill it from the answers of step 1.

- `story.claim`: the sentence of the claim. `story.flow`: the `id` of the walkthrough that tells the scenario.
- **At most 12 steps**, one per arrow, in order, each along a real arrow: `piece` is where the step happens and `from` is the piece that calls it (the build refuses a `from` → `piece` that is not an arrow of `edges`; a step with no `from` is not an arrow and draws no sequence). Each note is one or two sentences.
- **One case, no branches.** A step title holds none of the words `if`, `unless`, `otherwise`, `else`, `si`, `a menos que`, `en caso de`; the build refuses it. Branches and failures go in the `note`, in `risks` or in another walkthrough.
- **Every step has `code` or `no_code`.** `code` is `{path, pattern}` and `pattern` is a regular expression, never a line number; with `--repo` set, `--check` fails for a step whose file or pattern is not found. `no_code` is a short text with the reason there is no code ("A person does it by hand."). A step with neither is refused.
- Optional on a step: `travels` (what goes along the arrow, `"run id"`) and `fails` (`{note, evidence}`, where the flow fails; the step is painted red).
- A walkthrough that is not the story, or a trace made from a capture, is not judged by these rules.

### A condensed story (optional)

The story on the canvas can be large. A condensed story shows the same scenario in a different form: a Domain Storytelling sketch (actors, work objects and numbered sentences) that the app shows in the **Condensed story** tab. Make it only when the `explain-domain` skill is installed. If it is not installed, skip this step: the map is complete without it.

1. Run `explain-domain` in `fragment` mode. Its `SOURCE` is the story walkthrough of `pieces.json` and the code that its steps cite.
2. Copy the fragment to the map: `flowmap.py condensed <folder> --file <fragment> --name <slug> --title "<scenario>"`. When `explain-domain` splits the story into two or more stories, run the command once for each story, with a different `--name`. The tab shows the stories in the order of their names.

## 4. Pieces and arrows

**8 to 20 pieces.** One box per thing a person would name on a whiteboard, with the names of the code. Group the pieces into parts of the system with `view` (3 to 6 parts a person would name, for example the client, the service, the data, the outside systems): the atlas draws each part as a square, and a story names the part of each step. `--lint` flags a map of more than eight pieces that all sit in one part. The first piece is a base one, id `resumen`, titled "Resumen", with four `sections` on its page (Qué es, Cómo funciona, Qué es delicado, Qué falta): a person who opens the map starts there. It has no arrows and no `code`, so mark what it says as `deduced` unless you checked it in this session.

**Arrows with a verb** (`label`) and a `kind` (`call`, `write`, `read`, `event`, `ref`). Highlight the one path the map is about.

The `type` of a piece decides what its page must have; the page shows a line for each part, `present`, `missing` or `deduced, not checked`:

| Type | Parts its page needs |
|---|---|
| `service` | summary, facts, code, sequence |
| `database` | summary, facts (what it stores), model, code |
| `external` | summary, facts |
| `actor` | summary, sequence |
| `note` | summary |
| `rule` | summary, facts, code, table |

- **Sequence** is drawn by the build from the story, never written. A `service` or an `actor` that no step of the story names with an arrow has no sequence, and the check refuses it: either bring it into the story, or give it `no_diagram`, a short text with the reason ("Only the nightly job starts it, no story step involves it."). Only the story flow is read.
- A part you did not read from the code goes in `deduced` (a list of part names, `["facts"]`); it shows in amber and stays on the page.
- Anchor code with a **pattern** (`code: [{path, pattern}]`), never a line number. The build marks a piece "code changed" when the code under the pattern moves.
- A real screen belongs to the pieces that produce it: list it in their `media`, do not draw an arrow to it.

## 5. Optional parts, when the reader needs them

- **Data model** of a store (`type: "database"`): `entities`, a list of `{name, fields}`; the build draws one box per entity. Write keys and relations in the field text.
- **States** of any piece: `states` (names, the first is the start) and `transitions` (`{from, to, on}`). It reads well up to about 8 states and 14 transitions.
- **Decision table** of a `rule`: `table: {question, cases: [{when, result, note?, evidence?}]}`, one condition column; write several conditions in the `when` text.
- Other layers, all optional and pointing at pieces by id: `tags`, `opens` (the inside of a piece as another view), `uml` (Mermaid rendered to SVG), `traces` (the walkthrough read from a real capture).

## 6. Critical points, decisions and cards

- **Risks: 3 to 6.** Where data leaves, what fails open, what nobody watches, what is lost on a crash. Then the **decisions** behind them, with their cost (`why`, `rejected`, `cost`).
- Every risk and decision says how sure it is: `evidence` is `verified` (checked against the code now), `read` or `deduced`. Do not write `verified` for something you did not check in this session.
- **Cards: 10 to 15**, the questions someone in the reader's place would ask in a review, each answered by one piece.
- **Anchor** every number you state to the constant in the code, and mark what you did not check as `read` or `deduced`.
- Real captures and diagrams come after: capture them as screens of the same map (`add`, see `screens.md`) and name them in the `media` of their pieces. They come from a run on test data; never store a capture or a payload with patient or customer data.

## 7. Check, build and hand over

Go back to the answers of step 1: does the story prove the claim, and can the reader explain what they must? Cut what does not serve them.

```bash
python3 ~/.claude/skills/flow-map/scripts/flowmap.py pieces <folder> --check   # check only; exit 1 with the list of problems
python3 ~/.claude/skills/flow-map/scripts/flowmap.py pieces <folder> --lint    # writes nothing: stale, duplicate and orphan items
python3 ~/.claude/skills/flow-map/scripts/flowmap.py pieces <folder>           # check, build, record what changed
python3 ~/.claude/skills/flow-map/scripts/flowmap.py pieces <folder> --accept  # the code changed and the piece was reviewed
```

The build writes nothing when a reference does not resolve. Fix what `--check` prints, build, and tell the person to open the folder in the app (`flow-map open <folder>`). Say what is deduced and still unchecked.

## The map of a Claude Code session

A map of a live session is a map of pieces whose source holds `session`, and it may also name a `story`. Claude does not write it with this recipe: the hooks and a headless run fill it, by the rules of `live-session.md`. There the check asks nothing of the steps about `code` or `no_code` and nothing of the pieces about `no_diagram`, and the 12-step and condition-word rules still hold.
