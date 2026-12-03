# 09: The page of a data store

## Story
As a reader of a system map, I want the page of a data store to show what it stores and who writes and reads it, so that I understand the data without opening the code.

Requires: #6
UI: decided → `ui/boards/MapLevels.html`, state `pieza-datos`: the data model drawing and the writers and readers. The drawing of relations between entities is not built here.

## Acceptance criteria
- [ ] Given a piece of type data store whose source lists what it stores (entities, each with a name and its fields), when its page is built, then it has a section "Data model" with one box for each entity, in the order given, each box with the name and its fields.
- [ ] Given a data store, when its page is built, then it has a section "Who writes and reads it" that lists the pieces with an arrow of kind `write` into it and the pieces with an arrow of kind `read` out of it, each with the label of its arrow; a store nobody writes or reads says so.
- [ ] Given the table of types, when the page of a data store is built, then its list of parts (#7) has a line for the data model, present or missing, and a source whose entities are malformed is refused by the check with a message that names the piece and the entity.

## Plan
- Skill only: the page is a static document. The data model is drawn by code from the entities, with the same rules as the sequence: nothing placed by hand, nothing random, every text escaped, the same source gives the same drawing.
- A data store can list `entities`: a list of `{name, fields: [text]}`; a field is a short text, for example `run_id · text` (the author's own notation).
- The writers and readers come from the arrows the map already has (`kind` write and read), not from new data.
- The table of types of #7 gains a part for the data model, required of data stores and shown as present or missing; as with the other parts, a missing one is shown, not refused.
- A store that lists no entities keeps building as today.

## Out of scope
- Relations between entities (lines between boxes) and keys.
- Reading a schema from the code or a database.
- Refusing a data store that has no model (a missing part is shown only).
- The pages of a life cycle or a rule (#10, #11); the story view and the atlas.
- Session maps and the live updater (#13).

## Suggestions (your call)
- Keep the data model drawing next to the sequence code in the skill so the two drawings share the same small helpers (wrapping text, escaping).

## Decisions
- r11-entities: the author lists `entities` on the data store (assumption: the model cannot be deduced from the arrows; set aside: reading it from code, which the skill cannot do from here).
- r11-fields-as-text: a field is a short text in the author's notation (assumption: types and constraints differ by system; a structure would force one notation).
- r11-from-arrows: writers and readers come from the arrows of kind write and read (assumption: the map already records them).
- r11-part: the data model is a new part of the table of types for data stores, shown, not refused (by the decisions of #7 and #8: only `sequence` is gated).
- r11-facts-stay: `facts` stays shown as "what it stores" as in #7 (assumption: no break for sources already written).
