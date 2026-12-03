# 18: The fixed text of a page of a piece is in English

## Story
As a reader of a system map, I want the fixed titles of a page of a piece to be in English like the rest of the product, so that a page does not mix two languages.

Requires: #14
UI: none.

## Acceptance criteria
- [ ] Given the page of a piece, when it is built, then every fixed heading and label the skill writes is in English: the section headings (facts, UML diagrams, critical points, decisions, code, connections, questions answered here), the labels inside a risk and a decision (why, rejected, cost, source, what the document says, what contains it, severity), the marks on a decision, a risk and a piece of code (replaced by, confirmed, done, outdated, code not found, code changed) and the words for how sure a statement is.
- [ ] Given a map built before this story, when it is rebuilt, then what the author wrote (titles, summaries, notes, views, section titles) is kept exactly as written: only the fixed text changes.
- [ ] Given the app, when it shows a risk, a decision or a step with its evidence, then it uses the same English words as the page.

## Plan
- Skill: the fixed strings of `page` in `pieces.py` and the dictionaries `EVIDENCE`, `SEV_ES` and `LIFE_MARK`. `SEV_ES` is renamed (it is no longer Spanish) or removed if severity needs no translation.
- App: if the viewer, the pieces reader or the story reader hold the same Spanish words for evidence or severity, they change to the same English words; the words of the pages and of the app stay one set.
- Identifiers and data are not text of the page and do not change: piece ids, the id `resumen`, the id `sesion` of the session walkthrough, the names of views, the node `session` and its title, and everything an author wrote.
- The tests that assert a Spanish fixed text assert the English one.

## Out of scope
- Translating or changing the content a person or Claude wrote in a map, the base piece `resumen` and its four section titles, or the names of views.
- Making the language of the fixed text configurable.
- The text of the app's interface that is already English.

## Suggestions (your call)
- One table of fixed words per language-free concept, in one place, read by the page builder; the viewer keeps its own copy (ADR 0001).

## Decisions
- r19-english: the fixed text is English because the repo rule says everything the product writes is in English (supervisor, `--yolo`; AGENTS.md; set aside: keeping Spanish headings for the Spanish-speaking maps).
- r19-content-untouched: author content, ids and view names stay as written (supervisor, `--yolo`; they are data, and changing them would break older maps and the live updater).
- r19-same-words: the app and the pages share one set of words for evidence (assumption: a reader should see the same words on a card and on a page).
- r19-ev-words: the words for how sure a statement is are the ones the viewer already shows (`EV` in `viewer.html`): "checked against the code", "read earlier, not checked again", "deduced, not checked" (supervisor, `--yolo`; the app is already in English, so the pages follow it; the story reader embeds the same three).
- r19-app-marks: the app's own marks for a finished item (`LIFE_MARK` and the "confirmed" date in `viewer.html`) change to "done", "outdated" and "confirmed", and the two viewer-check assertions that read them change with them (supervisor, `--yolo`, answering the executor; otherwise the card says "hecha" and the page says "done").
- r19-zoom: the zoom overlay of a page is fixed text on a page and is translated ("Zoom in", "Zoom out", "Reset", "Close", "Enlarged diagram"); the viewer-check scenario `umlDiagramEnlarges` changes its button names (supervisor, `--yolo`).
- r19-tasks-left: the text the task list writes into a session page ("Tareas (N de M hechas)", "En curso:", "… abiertas más") is not changed: its title is a replacement key on old maps and renaming it would duplicate sections (supervisor, `--yolo`; reported as a risk).
- r19-changelog-left: the words of the change log (traza, pieza, tarjeta, …) shown in the Changes sheet are not changed (supervisor, `--yolo`; not page text and not in the criteria; reported as a risk).
- r19-old-map: an old map is simulated by planting an old Spanish page and rebuilding (supervisor, `--yolo`; the source has the same shape, only the page text differs).
