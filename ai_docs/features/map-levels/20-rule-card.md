# 20: A rule has its own card in the atlas

## Story
As a reader of a system map, I want a piece of type rule to look like a rule in the atlas, so that I tell a business rule from a service at a glance.

Requires: #11
UI: none new; the card follows the other types (a tag with the name of the type and a colour and shape of its own).

## Acceptance criteria
- [ ] Given a map with a piece of type `rule`, when the atlas is open, then its card is tagged "Rule" and has its own look (a colour or border different from a service), and a piece of any other type keeps its tag and look.

## Plan
- App only. Add `rule` to the table of piece types of the viewer and one line of style for its card, next to the lines of the other types. The pieces reader and the skill do not change.
- The style: a left-to-right accent that is not used by another type (for example a double border), in a colour that is not the amber of "missing" and not the red of "fails".

## Out of scope
- The page of a rule (#11) and the order of the types.
- Changing the other cards.

## Decisions
- r21-own-look: the rule card gets its own shape and colour (supervisor, `--yolo`; found on the real evals map, where a rule showed as "Service"; set aside: only the tag).
- r21-no-amber: the rule colour is neither amber nor red (assumption: amber means missing or deduced and red means fails, by the rules of the backlog).
