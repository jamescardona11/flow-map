# 31: The story of a map can also be read as a condensed story

## Story
As a reader of a system map, I want to read the story as a Domain Storytelling sketch in a tab of its own, so that I understand the workflow without panning and zooming over a large drawing.

Requires: #24
UI: a header button **Condensed story** next to Story. It opens a panel over the canvas with the sketch in a frame. The sketch and its player come from the `explain-domain` skill as they are. The app draws nothing of its own.

## Acceptance criteria
- [ ] Given a map folder with one or more `.html` files in `condensed-story/`, when the reader opens the map, then the header has a **Condensed story** button. A map with no such file has no button.
- [ ] Given that button, when the reader presses it, then a panel covers the canvas below the header and shows the first story (by file name) in an `<iframe sandbox="allow-scripts">`. Its script runs, and it cannot reach the app. With two or more files, a row of chips with the title of each story selects the story that shows.
- [ ] Given the open panel, when the reader presses Story, Tour (or `T`), Cards (or `S`), or Esc, then the panel closes. The same is true when the reader presses the button again. Opening the panel leaves the story, the tour and the cards.
- [ ] Given the skill, when `flowmap.py condensed <folder> --file F --name N [--title T]` runs, then `condensed-story/N.html` holds F. A fragment goes into a minimal page with the title T. The command refuses HTML that loads anything from outside, a name that is not a slug, and a folder that is not a map. In each of these cases it writes nothing.
- [ ] Given an open map, when the skill writes or replaces a condensed story, then the page reloads and lists it.

## Plan
- Skill: the `condensed` command reuses the check of `html` (`_check_html`). The recipe (`references/understand.md`) adds an optional step: run `explain-domain` in fragment mode on the story walkthrough, then `condensed`.
- App:
  - `server.ts` serves `.html` from `condensed-story/` with the sandbox CSP of the mocks.
  - `map-page.ts` lists the files in `DATA.condensed`.
  - `map-watcher.ts` watches the folder.
  - `viewer/condensed-reader.html` is the button and the panel.

## Out of scope
- A renderer of domain stories in the app or in the skill. `explain-domain` is the only renderer (ADR 0001: the app and the skill share only the folder).
- The recipe of a screen map. Any map with the folder shows the tab, but only the recipe of a map of pieces makes the file.
- **Export GIF** of the player inside the frame. The player makes a `blob:` URL, and the CSP of the map files allows only `data:` images, so the reader sees a broken picture with "If the download did not start, right-click the picture and save it." (checked in Chromium). The CSP does not change for this story.
- Opening a piece from a step of the sketch.

## Decisions
- r32-skill-writes-a-file: the skill writes the sketch into the map folder, and the app only shows it. The alternatives were a copy of the renderer in `skill/scripts/` and a new renderer in the viewer (user, 9 Dec 2026).
- r32-not-a-summary: the condensed story shows the same scenario in a different form. It does not replace the story on the canvas (user, 9 Dec 2026).
- r32-one-mode: the panel is one more mode of the canvas. Story, Tour and Cards close it, and it closes them (as r25-one-mode).
- r32-keys: while the panel is open, the keys of the canvas do nothing, except `T`, `S` and Esc. A key pressed in the frame goes to the player of the sketch.
- r32-optional: with no `explain-domain` skill, the recipe skips the step and the map has no tab.
- r32-tests-not-comments: the new code states its behavior in test names (`test/map-page.test.ts`, `test/html-screens.test.ts`, `test/open-map.test.ts`, `skill/tests/test_condensed.py`, scenario `condensedStory` of `tools/viewer-check.ts`), not in comments.
