# 14: The skill asks for the claim, the scenario and the reader before it draws

## Story
As a person asking Claude for a map, I want Claude to settle the claim, the scenario and the reader before it draws, so that the map answers my question instead of listing everything.

Requires: #1
UI: none.

## Acceptance criteria
- [ ] Given a person starts a map of pieces with `pieces --new`, when the folder is made, then its `pieces.json` already has a story to replace (a claim and one walkthrough with a step along each arrow), and the folder builds and passes the check as it is.
- [ ] Given the skill, when it is read, then its description names the three tasks (understand a system or flow, capture the screens of an app, follow a live session) and stays within the length a skill description may have; its main file only routes each task to the file that holds its steps; and every file it names exists and every file under `references/` is named by it.
- [ ] Given a person who asks for a map to understand a system, when Claude follows the recipe for that task, then the recipe tells it to settle three things with the person before it draws anything (the claim the map proves, the one scenario that proves it, and who will read it and what they must be able to explain), and then what to write, in order, up to the check.

## Plan
- Skill only. `scaffold` in `pieces.py` writes a `story` (`{flow, claim}` with a placeholder claim) and one walkthrough whose steps follow the arrows of the three example pieces, each step with a `no_code` placeholder, so the folder builds and passes the check with the rules of #5 and #8.
- `SKILL.md` becomes a short router: the shared rules (before touching anything, forbidden actions, test data), then one paragraph per task that names its file. The screens steps (capture loop, branches, update, redesign, HTML mocks, annotations, link) move, unchanged in meaning, to `references/screens.md`; the steps for a map of pieces move to a new `references/understand.md`, which starts with the three questions of criterion 3 and lists what the build now asks of a map (the story and its rules, the type of each piece and the diagram its page needs, `no_diagram`, the optional data model, states and decision table, the session story). The session part stays in `references/live-session.md`, which the router names.
- The description is rewritten once, in one paragraph, and tested for length against the limit of a skill description (1024 characters).
- The language of the fixed titles of a page is not touched here: it is story 18.

## Out of scope
- Changing the behaviour of the build, the check or the app beyond the scaffold.
- Asking the person the three questions in code (a prompt in the app): the recipe says it, the skill follows it.
- Rewriting the text of the screens task; it only moves.
- The language of the fixed titles of the pages (story 18).

## Suggestions (your call)
- Keep the router under about 80 lines so it is read whole each time the skill is used.

## Decisions
- r16-scaffold-story: the scaffold starts with a story (supervisor, `--yolo`; the recipe becomes executable: a new map already has the shape the check asks for; set aside: a scaffold with no story and a note in the docs).
- r16-router: one main file that routes, one reference per task (supervisor, `--yolo`; set aside: one long file with sections, which is what made the skill read as generic).
- r16-test-links: a test checks the description length and that the files the router names exist and none under `references/` is left unnamed (supervisor, `--yolo`; the only part of the documentation a test can hold without asserting prose).
- r16-prose-by-reading: that the recipe asks for the claim, the scenario and the reader is verified by reading, not by a test of its words (assumption: a test of the prose proves little).
- r16-language-apart: fixed titles in English is its own story (18) because it changes strings across the skill and its tests.
