"""Tests for a map of pieces: `pieces.json` is the source, `flowmap.py pieces` builds the map from it."""
import contextlib
import io
import json
import os
import re
import signal
import sys
import tempfile
import unittest
from html.parser import HTMLParser
from pathlib import Path
from xml.etree import ElementTree

try:
    import resource
except ImportError:  # no resource module on this platform: the failed-write test is skipped
    resource = None

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402
import pieces  # noqa: E402

EXAMPLES = Path(__file__).resolve().parents[2] / "test" / "map-examples"  # the two example stories, read by the app's browser check too


def example(name):
    return json.loads((EXAMPLES / name / "pieces.json").read_text())


SOURCE = {
    "title": "Shop",
    "nodes": [
        {"id": "api", "view": "System", "type": "service", "title": "api", "summary": "Takes the orders.", "tags": ["PHI"]},
        {"id": "db", "view": "System", "type": "database", "title": "db", "summary": "Keeps the orders."},
    ],
    "edges": [{"from": "api", "to": "db", "label": "writes", "kind": "write"}],
    "cards": [{"id": "c1", "q": "Where do orders live?", "a": "In db.", "piece": "db"}],
    "risks": [{"id": "r1", "title": "No backup", "severity": "high", "why": "An order can be lost.", "nodes": ["db"], "evidence": "deduced"}],
}


def story_step(**fields):
    """A step of the walkthrough `w` api → db with a place in the code; a field set to None is left out."""
    step = {"piece": "db", "from": "api", "title": "Writes the order", "code": {"path": "a.py", "pattern": "^x"}, **fields}
    return {key: value for key, value in step.items() if value is not None}


NO_DIAGRAM = "No step of the story involves it."


def extra_piece(id, type, **fields):
    """A piece to add to the nodes of SOURCE."""
    return {"id": id, "view": "System", "type": type, "title": id, "summary": f"The {id}.", **fields}


@contextlib.contextmanager
def file_size_limit(nbytes):
    """Every write of this process that would make a file longer than `nbytes` fails midway with OSError (a full disk, in small)."""
    old_handler, old_limit = signal.signal(signal.SIGXFSZ, signal.SIG_IGN), resource.getrlimit(resource.RLIMIT_FSIZE)
    resource.setrlimit(resource.RLIMIT_FSIZE, (nbytes, old_limit[1]))
    try:
        yield
    finally:
        resource.setrlimit(resource.RLIMIT_FSIZE, old_limit)
        signal.signal(signal.SIGXFSZ, old_handler)


class PiecesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "map"
        flowmap.init(self.root, title="Shop", platform="web")

    def write(self, source):
        (self.root / "pieces.json").write_text(json.dumps(source))

    def test_builds_a_valid_map_with_its_layers_and_logs_the_next_change(self):
        self.write(SOURCE)
        pieces.build(str(self.root), accept=False)
        self.assertEqual(flowmap.check(self.root), [])
        built = json.loads((self.root / "map.json").read_text())
        by_id = {s["id"]: s for s in built["screens"]}
        self.assertEqual(by_id["db"]["meta"]["risk"], "high")
        self.assertEqual(built["edges"][0]["kind"], "write")
        self.assertEqual(len(built["meta"]["cards"]), 1)

        self.write({**SOURCE, "nodes": SOURCE["nodes"][1:], "edges": [], "cards": [], "risks": []})  # the first piece, the entry of the map, goes
        pieces.build(str(self.root), accept=False)
        self.assertEqual(flowmap.check(self.root), [])
        self.write({**SOURCE, "nodes": SOURCE["nodes"][:1], "edges": [], "cards": [], "risks": []})
        pieces.build(str(self.root), accept=False)
        self.assertEqual([s["id"] for s in json.loads((self.root / "map.json").read_text())["screens"]], ["api"])
        self.assertEqual(flowmap.check(self.root), [])
        self.write(SOURCE)
        pieces.build(str(self.root), accept=False)

        self.write({**SOURCE, "cards": []})
        pieces.build(str(self.root), accept=False)
        changes = json.loads((self.root / "map.json").read_text())["meta"]["changes"]
        self.assertEqual([(c["op"], c["what"], c["id"]) for c in changes][:1], [("remove", "tarjeta", "c1")])  # newest first

    def test_a_piece_whose_view_changes_moves_to_the_flow_of_its_new_part_on_rebuild_the_part_left_with_no_piece_is_dropped_and_the_changes_list_records_the_move_as_a_change_of_the_piece(self):
        def rebuild(api_view):
            api, db = (extra_piece("api", "service", view=api_view), extra_piece("db", "database", view="Core"))
            self.write({**SOURCE, "nodes": [api, db], "cards": [], "risks": []})
            pieces.build(str(self.root), accept=False)
            built = json.loads((self.root / "map.json").read_text())
            return built, {s["id"]: s["flow"] for s in built["screens"]}, {f["title"]: f["id"] for f in built["flows"]}

        built, flow_of, parts = rebuild("Edge")
        self.assertEqual(sorted(parts), ["Core", "Edge"])
        self.assertEqual(flow_of["api"], parts["Edge"])

        built, flow_of, parts = rebuild("Core")  # into a part that exists
        self.assertEqual(flow_of["api"], parts["Core"])
        self.assertEqual(flow_of["db"], parts["Core"])
        self.assertEqual(sorted(parts), ["Core"], "Edge has no piece left")
        move = built["meta"]["changes"][0]
        self.assertEqual((move["op"], move["what"], move["id"]), ("change", "pieza", "api"))
        self.assertIn("view", move["text"])
        self.assertEqual(flowmap.check(self.root), [])

        built, flow_of, parts = rebuild("Data")  # into a part that is new
        self.assertEqual(flow_of["api"], parts["Data"])
        self.assertEqual(flow_of["db"], parts["Core"])
        self.assertEqual(flowmap.check(self.root), [])

    def test_a_piece_page_shows_its_uml_diagrams_and_a_missing_or_unsafe_file_is_a_problem(self):
        (self.root / "uml").mkdir()
        (self.root / "uml" / "flow.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10'/></svg>")
        uml = {"title": "Order flow", "kind": "secuencia", "file": "uml/flow.svg", "caption": "Who calls whom."}
        self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "uml": [uml]}, SOURCE["nodes"][1]]})
        pieces.build(str(self.root), accept=False)
        page = (self.root / "screens-src" / "api.html").read_text()
        self.assertIn("UML diagrams", page)
        self.assertIn("Order flow", page)
        self.assertIn("<svg", page)
        self.assertIn("<script", page)  # the page's own script enlarges a diagram; the SVG itself may hold none
        plain = (self.root / "screens-src" / "db.html").read_text()
        self.assertNotIn("UML diagrams", plain)
        self.assertNotIn("<script", plain)  # a piece without diagrams carries no overlay code
        self.assertNotIn("dialog", plain)

        for bad, expected in [({**uml, "file": "uml/nope.svg"}, "uml/nope.svg"), ({**uml, "file": "../outside.svg"}, "../outside.svg"), ({**uml, "file": "uml/flow.png"}, "uml/flow.png")]:
            self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "uml": [bad]}, SOURCE["nodes"][1]]})
            with self.assertRaises(flowmap.FlowMapError) as why:
                pieces.build(str(self.root), accept=False)
            self.assertIn(expected, str(why.exception))
            self.assertIn("api", str(why.exception))

    def test_a_piece_page_shows_its_sections_in_order_above_the_connections_and_a_malformed_one_is_a_problem(self):
        sections = [{"title": "Asked", "items": ["a1", "a2"]}, {"title": "Done", "items": ["d1"]}]
        self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "sections": sections}, SOURCE["nodes"][1]]})
        pieces.build(str(self.root), accept=False)
        page = (self.root / "screens-src" / "api.html").read_text()
        shown = ("Asked", "a1", "a2", "Done", "d1", "Connections")
        body = page[page.index("<div class='c'>"):]  # the style block before it holds short strings like "a1"
        for text in shown: self.assertIn(text, body)
        order = [body.index(text) for text in shown]
        self.assertEqual(order, sorted(order))
        self.assertNotIn("Asked", (self.root / "screens-src" / "db.html").read_text())

        for bad in ["Asked", [{"items": ["a1"]}], [{"title": "Asked", "items": "a1"}], [{"title": "Asked", "items": [1]}]]:
            self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "sections": bad}, SOURCE["nodes"][1]]})
            with self.assertRaises(flowmap.FlowMapError) as why:
                pieces.build(str(self.root), accept=False)
            self.assertIn("api", str(why.exception))
            self.assertIn("sections", str(why.exception))

    def test_refuses_a_source_that_names_a_piece_that_does_not_exist(self):
        self.write({**SOURCE, "edges": [{"from": "api", "to": "nowhere"}]})
        with self.assertRaises(flowmap.FlowMapError):
            pieces.build(str(self.root), accept=False)
        self.assertEqual(json.loads((self.root / "map.json").read_text())["screens"], [])

    def test_builds_a_map_of_kind_system_with_the_story_of_one_flow_builds_the_same_map_again_and_refuses_a_story_that_names_an_unknown_flow_or_has_no_claim(self):
        for name, claim, flow, step_count in (("evals-story", "A metric that is not declared disappears without error", "experiment", 8),
                                              ("session-story", "A reported defect becomes a test and then a fix", "session", 6)):
            with self.subTest(example=name):
                source = example(name)
                built = []
                for run in ("first", "again"):  # the same source in two folders: nothing in the map depends on the folder or the time
                    root = Path(self.tmp.name) / f"{name}-{run}"
                    flowmap.init(root, title="Example", platform="web")
                    (root / "pieces.json").write_text(json.dumps(source))
                    pieces.build(str(root), accept=False)
                    self.assertEqual(flowmap.check(root), [])
                    mp = json.loads((root / "map.json").read_text())
                    built.append({"kind": mp.get("kind"), "story": mp.get("story"), "edges": mp["edges"], "ids": [s["id"] for s in mp["screens"]],
                                  "walkthroughs": mp["meta"]["walkthroughs"], "placed": [s for s in mp["screens"] if {"x", "y", "pos"} & set(s)]})
                self.assertEqual(built[0]["kind"], "system")
                self.assertEqual(built[0]["story"], {"flow": flow, "claim": claim})
                self.assertEqual(len(built[0]["walkthroughs"][0]["steps"]), step_count)
                self.assertEqual(built[0]["placed"], [])  # the app works the places out; the map stores none
                self.assertEqual(built[0], built[1])

        source = example("evals-story")
        (self.root / "traces").mkdir()
        (self.root / "traces" / "run.json").write_text(json.dumps([{"at": 0, "name": "RUN_STARTED", "data": ""}]))
        with_trace = {**source, "traces": [{"id": "real-run", "title": "A real run", "file": "traces/run.json", "rules": [{"match": "^RUN_STARTED$", "piece": "runner"}]}]}
        story = source["story"]
        for case, bad in (("a flow that does not exist", {**source, "story": {**story, "flow": "nowhere"}}),
                          ("no claim", {**source, "story": {"flow": story["flow"]}}),
                          ("an empty claim", {**source, "story": {**story, "claim": ""}}),
                          ("a story that is not an object", {**source, "story": "experiment"}),
                          ("a flow that is a list", {**source, "story": {**story, "flow": ["experiment"]}}),
                          ("a trace as the flow", {**with_trace, "story": {**story, "flow": "real-run"}})):
            with self.subTest(refused=case):
                self.write(bad)
                self.assertTrue(any("story" in problem for problem in pieces.problems(str(self.root))))
                with self.assertRaises(flowmap.FlowMapError):
                    pieces.build(str(self.root), accept=False)
                self.assertEqual(json.loads((self.root / "map.json").read_text())["screens"], [])

    def test_refuses_a_failing_step_with_no_note_or_with_a_sureness_it_does_not_know_naming_the_step(self):
        source = example("evals-story")
        self.write(source)
        self.assertEqual(pieces.problems(str(self.root)), [])  # the two failing steps of the example are fine as written
        fail = source["walkthroughs"][0]["steps"][5]["fails"]  # step 6
        for case, bad in (("no note", {"evidence": fail["evidence"]}), ("an empty note", {**fail, "note": ""}),
                          ("an unknown sureness", {**fail, "evidence": "sure"}), ("no sureness", {"note": fail["note"]}),
                          ("a fails that is not an object", True), ("a sureness that is a list", {**fail, "evidence": ["verified"]})):
            with self.subTest(refused=case):
                changed = json.loads(json.dumps(source))
                changed["walkthroughs"][0]["steps"][5]["fails"] = bad
                self.write(changed)
                self.assertTrue(any("walkthrough experiment step 6" in problem and "fails" in problem for problem in pieces.problems(str(self.root))))
                with self.assertRaises(flowmap.FlowMapError):
                    pieces.build(str(self.root), accept=False)
                self.assertEqual(json.loads((self.root / "map.json").read_text())["screens"], [])

    def story_source(self, steps, other_steps=None):
        """SOURCE with the walkthrough `w` as its story; `other_steps` make a second walkthrough, `other`, that is not the story."""
        others = [{"id": "other", "title": "Other", "steps": other_steps}] if other_steps is not None else []
        return {**SOURCE, "walkthroughs": [{"id": "w", "title": "W", "steps": steps}, *others], "story": {"flow": "w", "claim": "Orders are saved"}}

    def assert_refused(self, source, *named):
        """`--check` and the build both refuse `source` with one line that holds every word of `named`."""
        self.write(source)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(flowmap.main(["pieces", str(self.root), "--check"]), 1, out.getvalue())
        self.assertTrue(any(all(word in line for word in named) for line in out.getvalue().splitlines()), out.getvalue())
        with self.assertRaises(flowmap.FlowMapError) as refused:
            pieces.build(str(self.root), accept=False)
        self.assertTrue(any(all(word in line for word in named) for line in str(refused.exception).splitlines()), str(refused.exception))

    def test_refuses_a_story_of_more_than_12_steps_saying_how_many_it_has_and_that_12_is_the_most_and_passes_12_and_a_longer_flow_that_is_not_the_story(self):
        self.assert_refused(self.story_source([story_step()] * 13), "walkthrough w", "13", "12")
        self.write(self.story_source([story_step()] * 12))
        self.assertEqual(pieces.problems(str(self.root)), [])
        self.write(self.story_source([story_step()] * 2, other_steps=[story_step()] * 13))
        self.assertEqual(pieces.problems(str(self.root)), [])

    def test_refuses_a_story_step_whose_title_holds_a_condition_word_naming_the_step_and_the_word_and_passes_the_same_letters_inside_other_words(self):
        def titled(title, **fields): return self.story_source([story_step(), story_step(title=title, **fields)])
        refused = [
            ("if", "Writes the order if it is new"), ("unless", "Writes the order unless it exists"), ("otherwise", "Otherwise the order is dropped"),
            ("else", "Sends the order anywhere else"), ("si", "Guarda el pedido si es nuevo"), ("a menos que", "Guarda el pedido a menos que exista"),
            ("en caso de", "Avisa en caso de error"),
            ("if", "Writes the order IF it is new"), ("si", "Si es nuevo, guarda el pedido"), ("en caso de", "Avisa en  caso\nde error"),  # any case, any whitespace
        ]
        for word, title in refused:
            with self.subTest(title=title):
                self.assert_refused(titled(title), "walkthrough w step 2", f'"{word}"', "no branches")
        passes = [
            titled("A signal is sent elsewhere"), titled("Notifica el sí"), titled("No falla sino que avisa"), titled("Shows the diff of a gift"),  # whole words only; "sino" is not a condition
            titled("Writes the order", note="Only if it is new"),  # the note is not judged
            self.story_source([story_step()], other_steps=[story_step(title="Writes the order if it is new")]),  # nor is a flow that is not the story
        ]
        for source in passes:
            with self.subTest(source=source["walkthroughs"]):
                self.write(source)
                self.assertEqual(pieces.problems(str(self.root)), [])

    def test_refuses_a_story_step_with_no_code_and_no_reason_naming_the_step_and_passes_a_step_that_says_why_it_has_no_code(self):
        self.assert_refused(self.story_source([story_step(), story_step(code=None)]), "walkthrough w step 2", "no_code")
        self.assert_refused(self.story_source([story_step(), story_step(code=None, no_code="")]), "walkthrough w step 2", "no_code")  # an empty text is no reason
        self.assert_refused(self.story_source([story_step()], other_steps=[story_step(code=None, no_code=3)]), "walkthrough other step 1", "no_code")  # the reason is a text in every flow
        for case, source in (("a reason instead of code", self.story_source([story_step(), story_step(code=None, no_code="A person does it by hand.")])),
                             ("no code and no reason in a flow that is not the story", self.story_source([story_step()], other_steps=[story_step(code=None)]))):
            with self.subTest(passes=case):
                self.write(source)
                self.assertEqual(pieces.problems(str(self.root)), [])

    def test_refuses_a_story_phase_that_is_not_a_text_or_is_missing_on_the_first_step_or_comes_back_after_another_began_naming_the_step_and_passes_a_step_with_no_phase_as_a_continuation_and_the_build_copies_phase(self):
        def phased(*phases, **other): return self.story_source([story_step(phase=phase) for phase in phases], **other)  # None leaves `phase` out of the step
        refused = [
            ("a phase that is a number", phased("Setup", 3), ("walkthrough w step 2", "phase")),
            ("an empty phase", phased("Setup", ""), ("walkthrough w step 2", "phase")),
            ("a phase that is a list", phased("Setup", ["Run"]), ("walkthrough w step 2", "phase")),
            ("a first step with no phase while a later one has one", phased(None, "Run"), ("walkthrough w step 1", "phase")),
            ("a phase name that returns after another began", phased("Setup", "Run", "Setup"), ("walkthrough w step 3", "phase", "Setup")),
            ("a returning name that a step with no phase sits between", phased("Setup", None, "Run", None, "Setup"), ("walkthrough w step 5", "phase", "Setup")),
        ]
        for case, source, named in refused:
            with self.subTest(refused=case):
                self.assert_refused(source, *named)
        passes = [
            ("a step with no phase continues the phase before it", phased("Setup", None, "Run", None)),
            ("the same phase named twice in a row is one phase", phased("Setup", "Setup", "Run")),
            ("no phase on any step", phased(None, None)),
            ("a bad phase and a returning name in a walkthrough that is not the story", self.story_source([story_step()], other_steps=[story_step(phase=3), story_step(phase="A"), story_step(phase="B"), story_step(phase="A")])),
        ]
        for case, source in passes:
            with self.subTest(passes=case):
                self.write(source)
                self.assertEqual(pieces.problems(str(self.root)), [])
        self.write(phased("Setup", None, "Run", None))
        pieces.build(str(self.root), accept=False)
        built = json.loads((self.root / "map.json").read_text())["meta"]["walkthroughs"][0]["steps"]
        self.assertEqual([step.get("phase") for step in built], ["Setup", None, "Run", None])  # copied as written, never filled in
        self.assertEqual([("phase" in step) for step in built], [True, False, True, False])

    def test_a_session_map_keeps_its_story_in_map_json_and_asks_no_code_of_its_steps_but_still_refuses_more_than_12_steps_and_a_condition_word_in_a_title(self):
        session = {"cwd": "/work", "day": "2026-12-03"}
        def session_story(steps): return {**self.story_source(steps), "session": session}
        no_code = lambda count: [story_step(code=None) for _ in range(count)]  # a session cannot read the code: no code and no no_code
        self.write(session_story(no_code(2)))
        self.assertEqual(pieces.problems(str(self.root)), [])
        pieces.build(str(self.root), accept=False)
        mp = json.loads((self.root / "map.json").read_text())
        self.assertEqual(mp.get("story"), {"flow": "w", "claim": "Orders are saved"})
        self.assertNotIn("kind", mp)  # only a system map says it is one
        self.assertTrue(mp["meta"]["live"])

        self.assert_refused(session_story(no_code(13)), "walkthrough w", "13", "12")
        self.assert_refused(session_story([story_step(code=None), story_step(code=None, title="Writes the order if it is new")]), "walkthrough w step 2", '"if"', "no branches")

        without_story = {key: value for key, value in session_story(no_code(2)).items() if key != "story"}
        self.write(without_story)
        pieces.build(str(self.root), accept=False)  # the map built above had a story: the source no longer names one
        self.assertNotIn("story", json.loads((self.root / "map.json").read_text()))

    def test_refuses_a_story_piece_that_needs_a_sequence_and_has_none_and_gives_no_reason_naming_the_piece_and_passes_it_when_it_says_why_in_no_diagram(self):
        def story_with(*pieces, **kwargs): return {**self.story_source([story_step()], **kwargs), "nodes": SOURCE["nodes"] + list(pieces)}
        sampler, person = extra_piece("sampler", "service"), extra_piece("person", "actor")
        origin_less = lambda **kwargs: self.story_source([story_step(piece="api", **{"from": None})], **kwargs)  # the only step that names api has no origin: not an arrow
        for case, source, named in (("a service no step names", story_with(sampler), "sampler"),
                                    ("an actor no step names", story_with(person), "person"),
                                    ("a service whose only step has no origin", origin_less(), "api"),
                                    ("a service that only a flow that is not the story names with an arrow", origin_less(other_steps=[story_step()]), "api")):
            with self.subTest(refused=case):
                self.assert_refused(source, named, "no sequence")
        for case, source in (("a service the story names as an origin", story_with()),
                             ("a service and an actor that say why they have no diagram", story_with({**sampler, "no_diagram": NO_DIAGRAM}, {**person, "no_diagram": NO_DIAGRAM}))):
            with self.subTest(passes=case):
                self.write(source)
                self.assertEqual(pieces.problems(str(self.root)), [])

    def test_judges_no_piece_for_a_diagram_on_a_map_with_no_story_or_a_session_map_or_for_a_type_that_needs_no_sequence(self):
        unnamed_service_and_actor = [extra_piece("sampler", "service"), extra_piece("person", "actor")]
        unnamed_others = [extra_piece("store", "database"), extra_piece("outside", "external"), extra_piece("memo", "note")]
        story = self.story_source([story_step()])
        no_story = {**SOURCE, "walkthroughs": [{"id": "w", "title": "W", "steps": [story_step()]}]}
        for case, source in (("a map with no story", {**no_story, "nodes": SOURCE["nodes"] + unnamed_service_and_actor}),
                             ("a session map that has a story", {**story, "session": {"cwd": "/work", "day": "2026-12-03"}, "nodes": SOURCE["nodes"] + unnamed_service_and_actor}),
                             ("a database, an external system and a note that no step names", {**story, "nodes": SOURCE["nodes"] + unnamed_others})):
            with self.subTest(case):
                self.write(source)
                self.assertEqual(pieces.problems(str(self.root)), [])

    def test_a_piece_may_name_an_icon_from_the_list_which_reaches_the_map_and_a_piece_that_names_none_has_no_icon_in_it(self):
        self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "icon": "shield"}, SOURCE["nodes"][1]]})
        self.assertEqual(pieces.problems(str(self.root)), [])
        pieces.build(str(self.root), accept=False)
        screens = {s["id"]: s for s in json.loads((self.root / "map.json").read_text())["screens"]}
        self.assertEqual(screens["api"]["meta"]["icon"], "shield")
        self.assertNotIn("icon", screens["db"]["meta"])

    def test_a_decision_and_a_risk_keep_their_tags_and_a_tag_with_a_bar_is_refused_naming_the_item(self):
        decision = {"id": "d1", "title": "Queue the orders", "why": "A slow db must not block the api.", "nodes": ["db"], "evidence": "deduced", "tags": ["shop", "PHI"]}
        risk = {**SOURCE["risks"][0], "tags": ["shop"]}
        self.write({**SOURCE, "decisions": [decision], "risks": [risk]})
        pieces.build(str(self.root), accept=False)
        meta = json.loads((self.root / "map.json").read_text())["meta"]
        self.assertEqual(meta["decisions"][0]["tags"], ["shop", "PHI"])
        self.assertEqual(meta["risks"][0]["tags"], ["shop"])

        for kind, item in (("decisions", decision), ("risks", risk)):
            with self.subTest(kind=kind):
                self.write({**SOURCE, "decisions": [decision], "risks": [risk], kind: [{**item, "tags": ["a|b"]}]})
                with self.assertRaises(flowmap.FlowMapError) as caught:
                    pieces.build(str(self.root), accept=False)
                self.assertIn(f"{item['id']}: a tag cannot hold the character |", str(caught.exception))

    def test_starts_a_map_of_pieces_with_a_story_to_replace_that_builds_and_passes_the_check_as_it_is(self):
        fresh = Path(self.tmp.name) / "fresh"
        quiet = io.StringIO()
        with contextlib.redirect_stdout(quiet), contextlib.redirect_stderr(quiet):
            self.assertEqual(flowmap.main(["pieces", str(fresh), "--new", "Shop"]), 0, quiet.getvalue())
            self.assertEqual(flowmap.main(["pieces", str(fresh), "--check"]), 0, quiet.getvalue())
        self.assertEqual(flowmap.check(fresh), [])
        built = json.loads((fresh / "map.json").read_text())
        self.assertEqual(len(built["screens"]), 3)

        source = json.loads((fresh / "pieces.json").read_text())
        self.assertTrue(source["story"]["claim"].strip())
        flow = next(w for w in source["walkthroughs"] if w["id"] == source["story"]["flow"])
        self.assertEqual([(s["from"], s["piece"]) for s in flow["steps"]], [("client", "service"), ("service", "store")])
        self.assertTrue(all(s["no_code"].strip() for s in flow["steps"]))
        self.assertEqual(built["story"], source["story"])

        with contextlib.redirect_stdout(quiet), contextlib.redirect_stderr(quiet):
            self.assertEqual(flowmap.main(["pieces", str(fresh), "--new", "Shop"]), 1)

    def test_a_term_inside_the_definition_of_another_term_does_not_break_the_page(self):
        self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "summary": "The api and the db."}, SOURCE["nodes"][1]],
                    "glossary": [{"id": "api", "term": "api", "def": "It talks to the db."}, {"id": "db", "term": "db", "def": "Behind the api."}]})
        pieces.build(str(self.root), accept=False)
        page = (self.root / "screens-src" / "api.html").read_text()
        self.assertIn('<abbr title="It talks to the db.">api</abbr> and the <abbr title="Behind the api.">db</abbr>', page)


    def test_a_trace_becomes_a_walkthrough_with_what_travelled_and_a_piece_opens_its_inside(self):
        (self.root / "trace.json").write_text(json.dumps([{"at": 40, "name": "SAVE", "data": {"order": 7}}, {"at": 10, "name": "ASK", "data": "hello"}, {"at": 50, "name": "NOISE", "data": ""}]))
        self.write({**SOURCE, "nodes": SOURCE["nodes"] + [{"id": "rows", "view": "Inside db", "type": "database", "title": "rows", "summary": "One row per order."}],
                    "traces": [{"id": "t", "title": "Real", "file": "trace.json", "rules": [{"match": "^ASK$", "piece": "api"}, {"match": "^SAVE$", "piece": "db", "from": "api", "title": "Saved"}]}]})
        self.write({**json.loads((self.root / "pieces.json").read_text()), "nodes": [{**n, **({"opens": "Inside db"} if n["id"] == "db" else {})} for n in json.loads((self.root / "pieces.json").read_text())["nodes"]]})
        pieces.build(str(self.root), accept=False)
        built = json.loads((self.root / "map.json").read_text())
        steps = built["meta"]["walkthroughs"][0]["steps"]
        self.assertEqual([(s["piece"], s["event"], s["at"]) for s in steps], [("api", "ASK", 0), ("db", "SAVE", 30)])
        self.assertIn('"order": 7', steps[1]["payload"])
        inside = next(s for s in built["screens"] if s["id"] == "db")["meta"]["opens"]
        self.assertEqual([f["id"] for f in built["flows"] if f.get("hidden")], [inside])

        subprocess_free = json.loads((self.root / "map.json").read_text())  # the person shows the inside again: the next build keeps it shown
        next(f for f in subprocess_free["flows"] if f["id"] == inside).pop("hidden")
        (self.root / "map.json").write_text(json.dumps(subprocess_free))
        pieces.build(str(self.root), accept=False)
        self.assertEqual([f["id"] for f in json.loads((self.root / "map.json").read_text())["flows"] if f.get("hidden")], [])

    def test_a_wrong_trace_or_inside_is_reported_as_a_problem(self):
        (self.root / "trace.json").write_text(json.dumps([{"at": 1, "name": "ASK"}]))
        trace = {"id": "t", "title": "Real", "file": "trace.json", "rules": [{"match": "(", "piece": "api"}]}
        for source in ({**SOURCE, "traces": [trace]},
                       {**SOURCE, "traces": [{**trace, "file": "../trace.json"}]},
                       {**SOURCE, "nodes": [{**n, "opens": "System"} for n in SOURCE["nodes"]]}):
            self.write(source)
            with self.assertRaises(flowmap.FlowMapError):
                pieces.build(str(self.root), accept=False)

    def test_the_check_reports_a_step_whose_code_is_not_found_in_the_repo_naming_the_step_and_the_build_still_works(self):
        code_tree = str(EXAMPLES / "evals-story" / "code")
        def changed(step, **code):  # the evals example with the `code` of one step (1-based) changed
            source = example("evals-story")
            source["walkthroughs"][0]["steps"][step - 1]["code"].update(code)
            return source
        rows = [
            ("every place is found", {**example("evals-story"), "repo": code_tree}, 0, ()),
            ("a file that is not in the repo", {**changed(1, path="gateway/missing.py"), "repo": code_tree}, 1, ("walkthrough experiment step 1", "gateway/missing.py")),
            ("a place that is not in its file", {**changed(5, pattern="^def nowhere"), "repo": code_tree}, 1, ("walkthrough experiment step 5", "^def nowhere")),
            ("no repo said: nothing to look in", changed(1, path="gateway/missing.py"), 0, ()),
        ]
        for case, source, exit_code, named in rows:
            with self.subTest(case=case):
                self.write(source)
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    self.assertEqual(flowmap.main(["pieces", str(self.root), "--check"]), exit_code, out.getvalue())
                if named: self.assertTrue(any(all(word in line for word in named) for line in out.getvalue().splitlines()), out.getvalue())
                else: self.assertEqual(out.getvalue().strip(), "ok")
                with contextlib.redirect_stdout(io.StringIO()):
                    pieces.build(str(self.root), accept=False)  # as with the code of a piece that is not found: the map is built
                self.assertEqual(len(json.loads((self.root / "map.json").read_text())["screens"]), len(source["nodes"]))

    def test_a_step_whose_code_file_is_not_valid_utf8_is_reported_as_not_found_like_a_missing_file_and_neither_the_check_nor_the_build_crashes(self):
        repo = Path(self.tmp.name) / "repo"
        (repo / "gateway").mkdir(parents=True)
        (repo / "gateway" / "binary.dat").write_bytes(b"\xff\xfe")
        source = example("evals-story")
        source["walkthroughs"][0]["steps"][0]["code"]["path"] = "gateway/binary.dat"
        self.write({**source, "repo": str(repo)})
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(flowmap.main(["pieces", str(self.root), "--check"]), 1, out.getvalue())
        self.assertIn(f"walkthrough experiment step 1: code gateway/binary.dat is not found in {repo}", out.getvalue().splitlines())
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(flowmap.main(["pieces", str(self.root)]), 0)

    def test_a_malformed_source_is_reported_as_problems_naming_the_item_and_the_field_never_a_crash(self):
        def node(**fields): return {**SOURCE, "nodes": [{**SOURCE["nodes"][0], **fields}, SOURCE["nodes"][1]]}
        without = lambda item, key: {k: v for k, v in item.items() if k != key}
        def store(**fields): return {**SOURCE, "nodes": [SOURCE["nodes"][0], {**SOURCE["nodes"][1], **fields}]}
        def with_step(**fields): return {**SOURCE, "walkthroughs": [{"id": "w", "title": "W", "steps": [{"piece": "db", "from": "api", "title": "1 · writes", **fields}]}]}
        decision = {"id": "d1", "title": "Queue the orders", "why": "A slow db must not block the api.", "nodes": ["db"], "evidence": "deduced"}
        table = {"question": "May the session count?", "cases": [{"when": "evals is off", "result": "refuse"}, {"when": "evals is on", "result": "accept"}]}
        def rule(table): return node(type="rule", table=table)
        def with_cases(case): return {**table, "cases": [table["cases"][0], case]}  # the second case is the one that is wrong
        rows = [
            (node(icon="rocket"), ("api", "icon")),
            (node(icon=7), ("api", "icon")),
            (node(code=[{"path": "a.py"}]), ("api", "code anchor")),
            (node(code=[{"path": "a.py", "pattern": "("}]), ("api", "code anchor")),
            (node(code=["a.py"]), ("api", "code anchor")),
            ({**SOURCE, "nodes": [without(SOURCE["nodes"][0], "title"), SOURCE["nodes"][1]]}, ("api", "title")),
            ({**SOURCE, "decisions": [without(decision, "title")]}, ("d1", "title")),
            ({**SOURCE, "risks": [without(SOURCE["risks"][0], "title")]}, ("r1", "title")),
            (node(tags=3), ("api", "tags")),
            (node(media=["x"]), ("api", "media")),
            ({**SOURCE, "cards": "x"}, ("cards",)),
            ({**SOURCE, "cards": [without(SOURCE["cards"][0], "q")]}, ("c1", "q")),
            ({**SOURCE, "glossary": [{"id": "g1", "def": "A thing."}]}, ("g1", "term")),
            ({**SOURCE, "decisions": [{**decision, "status": "replaced", "replaced_by": "zz"}]}, ("d1", "replaced_by")),
            ({**SOURCE, "decisions": [{**decision, "status": "paused"}]}, ("d1", "status")),
            ({**SOURCE, "risks": [{**SOURCE["risks"][0], "status": "paused"}]}, ("r1", "status")),
            (node(status="paused"), ("api", "status")),
            ({**SOURCE, "decisions": [decision], "risks": [{**SOURCE["risks"][0], "status": "replaced", "replaced_by": "d1"}]}, ("r1", "status")),  # only a decision is replaced
            (node(status="replaced"), ("api", "status")),
            (node(status=["done"]), ("api", "status")),
            ({**SOURCE, "decisions": [{**decision, "confirmed": "2026-02-30"}]}, ("d1", "confirmed")),
            ({**SOURCE, "risks": [{**SOURCE["risks"][0], "confirmed": "2026-1-5"}]}, ("r1", "confirmed")),
            (node(confirmed="20260101"), ("api", "confirmed")),
            (node(confirmed=20260101), ("api", "confirmed")),
            ({**SOURCE, "decisions": [{**decision, "confirmed": "2999-12-31"}]}, ("d1", "confirmed")),
            ({**SOURCE, "risks": [{**SOURCE["risks"][0], "confirmed": "2999-12-31"}]}, ("r1", "confirmed")),
            (node(confirmed="2999-12-31"), ("api", "confirmed")),
            (with_step(travels=3), ("walkthrough w step 1", "travels")),
            (with_step(travels=""), ("walkthrough w step 1", "travels")),
            (with_step(code="a.py"), ("walkthrough w step 1", "code")),
            (with_step(code={"pattern": "^x"}), ("walkthrough w step 1", "code")),
            (with_step(code={"path": "a.py"}), ("walkthrough w step 1", "code")),
            (with_step(code={"path": "a.py", "pattern": "("}), ("walkthrough w step 1", "code")),
            ({**SOURCE, "nodes": [SOURCE["nodes"][0], {**SOURCE["nodes"][1], "type": "external", "deduced": ["code"]}]}, ("db", "deduced", "code")),  # an outside system has no code of ours
            (node(type="note", deduced=["facts"]), ("api", "deduced", "facts")),
            (node(type="actor", deduced=["code"]), ("api", "deduced", "code")),
            ({**SOURCE, "nodes": [SOURCE["nodes"][0], {**SOURCE["nodes"][1], "deduced": ["stores"]}]}, ("db", "deduced", "stores")),  # what a store keeps is its facts: there is no part `stores`
            (node(deduced=["colour"]), ("api", "deduced", "colour")),
            (node(deduced=["code", ["x"]]), ("api", "deduced")),
            (node(deduced="code"), ("api", "deduced")),
            (node(no_diagram=""), ("api", "no_diagram")),  # an empty text is no reason, on a map with no story too
            (node(no_diagram=3), ("api", "no_diagram")),
            (node(no_diagram=["x"]), ("api", "no_diagram")),
            (store(entities="orders"), ("db", "entities")),
            (store(entities=[{"name": "orders", "fields": []}, {"fields": ["id"]}]), ("db", "entity 2", "name")),  # an entity with no name is named by its place
            (store(entities=[{"name": "orders", "fields": "id"}]), ("db", "orders", "fields")),
            (store(entities=[{"name": "orders", "fields": ["id", 3]}]), ("db", "orders", "fields")),
            (node(states=["queued", "", "saved"]), ("api", "state 2", "name")),
            (node(states=["queued", "   "]), ("api", "state 2", "name")),  # a blank text is no name
            (node(states=["queued", 3]), ("api", "state 2", "name")),
            (node(states=["queued", "queued"]), ("api", "queued", "twice")),
            (node(states=["queued"], transitions=[{"from": "queued", "to": "gone", "on": "x"}]), ("api", "transition 1", "gone", "not a state")),
            (node(transitions=[{"from": "queued", "to": "running", "on": "x"}]), ("api", "transition 1", "queued", "not a state")),  # no states listed: every end is unknown
            (node(states=["queued", "running"], transitions=[{"from": "queued", "to": "running"}]), ("api", "transition 1", "on")),
            (node(states=["queued", "running"], transitions=[{"from": "queued", "to": "running", "on": ""}]), ("api", "transition 1", "on")),
            (node(states=["queued", "running"], transitions=[{"from": ["queued"], "to": "running", "on": "x"}]), ("api", "transition 1", "from")),  # a list cannot be looked up among the states
            (node(states="queued"), ("api", "states")),
            (node(transitions="queued"), ("api", "transitions")),
            (rule("when it is off"), ("api", "table")),
            (rule(without(table, "question")), ("api", "question")),
            (rule({**table, "question": ""}), ("api", "question")),
            (rule({**table, "question": 3}), ("api", "question")),
            (rule(without(table, "cases")), ("api", "cases")),
            (rule({**table, "cases": []}), ("api", "cases")),
            (rule({**table, "cases": "refuse"}), ("api", "cases")),
            (rule(with_cases("refuse")), ("api", "case 2")),  # a case that is not an object
            (rule(with_cases(without(table["cases"][1], "when"))), ("api", "case 2", "when")),  # a case is named by its place
            (rule(with_cases({**table["cases"][1], "when": ""})), ("api", "case 2", "when")),
            (rule(with_cases(without(table["cases"][1], "result"))), ("api", "case 2", "result")),
            (rule(with_cases({**table["cases"][1], "note": 3})), ("api", "case 2", "note")),
            (rule(with_cases({**table["cases"][1], "note": ["x"]})), ("api", "case 2", "note")),
            (rule(with_cases({**table["cases"][1], "evidence": "guess"})), ("api", "case 2", "evidence")),
            (rule(with_cases({**table["cases"][1], "evidence": ["verified"]})), ("api", "case 2", "evidence")),  # a list cannot be looked up among the three words
            (node(deduced=["table"]), ("api", "deduced", "table", "does not need")),  # only a rule has a decision table
        ]
        for source, named in rows:
            with self.subTest(source=source, named=named):
                self.write(source)
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = flowmap.main(["pieces", str(self.root), "--check"])
                self.assertEqual(code, 1)
                self.assertTrue(any(all(word in line for word in named) for line in out.getvalue().splitlines()), out.getvalue())
                with self.assertRaises(flowmap.FlowMapError) as refused:
                    pieces.build(str(self.root), accept=False)
                self.assertTrue(any(all(word in line for word in named) for line in str(refused.exception).splitlines()), str(refused.exception))

        valid = {**SOURCE, "nodes": [{**SOURCE["nodes"][0], "status": "active", "confirmed": "2000-01-01", "deduced": ["code", "sequence"]}, {**SOURCE["nodes"][1], "status": "done", "deduced": ["facts"]}],  # a service may say its sequence is deduced even on a map with no story
                 "decisions": [{**decision, "status": "done", "confirmed": "2000-01-01"}, {**decision, "id": "d2", "status": "replaced", "replaced_by": "d3"}, {**decision, "id": "d3", "status": "outdated"}],
                 "risks": [{**SOURCE["risks"][0], "status": "outdated", "confirmed": "2000-01-01"}]}
        self.write(valid)
        self.assertEqual(pieces.problems(str(self.root)), [])
        with contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(flowmap.main(["pieces", str(self.root), "--check"]), 0)
        full_table = {"question": "May the session count?", "cases": [{"when": "evals is off", "result": "refuse", "note": "checked on every call", "evidence": "verified"},
                                                                       {"when": "evals is on", "result": "accept"}, {"when": "unknown", "result": "ask", "evidence": "deduced"}, {"when": "old", "result": "retry", "evidence": "read"}]}
        self.write({**valid, "nodes": valid["nodes"] + [extra_piece("policy", "rule", table=full_table, deduced=["table"])]})  # a rule may say its table is deduced
        self.assertEqual(pieces.problems(str(self.root)), [])

    def test_a_piece_page_marks_done_and_outdated_decisions_and_risks_and_shows_the_confirmed_date_and_leaves_plain_items_as_they_were(self):
        def block(page, title):
            start = page.rindex("<div class='d", 0, page.index(title))
            return page[start:page.index("</div>", start)]
        plain_decision = {"id": "dp", "title": "Queue orders", "why": "A slow db must not block the api.", "nodes": ["db"], "evidence": "deduced"}
        self.write({**SOURCE, "decisions": [plain_decision]})
        pieces.build(str(self.root), accept=False)
        before = (self.root / "screens-src" / "db.html").read_text()

        marked = [
            {**plain_decision, "id": "dd", "title": "Finished decision", "status": "done", "confirmed": "2000-01-01"},
            {**plain_decision, "id": "do", "title": "Dropped decision", "status": "outdated", "confirmed": "2000-02-02"},
            {**plain_decision, "id": "dr", "title": "Replaced decision", "status": "replaced", "replaced_by": "dp", "confirmed": "2000-03-03"},
        ]
        risks = [SOURCE["risks"][0], {**SOURCE["risks"][0], "id": "rd", "title": "Finished risk", "status": "done", "confirmed": "2000-04-04"},
                 {**SOURCE["risks"][0], "id": "ro", "title": "Dropped risk", "status": "outdated"}]
        self.write({**SOURCE, "decisions": [plain_decision] + marked, "risks": risks})
        pieces.build(str(self.root), accept=False)
        after = (self.root / "screens-src" / "db.html").read_text()

        self.assertIn(">done<", block(after, "Finished decision"))  # the mark itself: the class of the block already says "done"
        self.assertIn("confirmed 2000-01-01", block(after, "Finished decision"))
        self.assertIn(">outdated<", block(after, "Dropped decision"))
        self.assertIn("confirmed 2000-02-02", block(after, "Dropped decision"))
        self.assertIn(">done<", block(after, "Finished risk"))
        self.assertIn("confirmed 2000-04-04", block(after, "Finished risk"))
        self.assertIn(">outdated<", block(after, "Dropped risk"))
        self.assertNotIn("confirmed", block(after, "Dropped risk"))
        self.assertIn("replaced by", block(after, "Replaced decision"))
        for word in (">done<", ">outdated<"): self.assertNotIn(word, block(after, "Replaced decision"))
        self.assertIn("line-through", after)
        self.assertIn("opacity", after)
        for title in ("Queue orders", "No backup"): self.assertEqual(block(after, title), block(before, title))  # a plain item has no new markup

    def test_rebuilding_an_older_map_keeps_what_the_author_wrote_in_spanish_and_writes_every_fixed_text_of_the_page_in_english(self):
        repo = Path(self.tmp.name) / "repo"
        (repo / "src").mkdir(parents=True)
        (repo / "src" / "pagos.py").write_text("def cobrar():\n    return 1\n")
        why = {"why": "Menos llamadas.", "nodes": ["api"]}
        source = {"title": "Tienda", "repo": str(repo), "nodes": [
            {"id": "api", "view": "Sistema", "type": "service", "title": "Pasarela de pagos", "summary": "Cobra al cliente.", "facts": [{"k": "Lenguaje", "v": "Python"}],
             "code": [{"path": "src/pagos.py", "pattern": "^def cobrar", "note": "El cobro"}, {"path": "src/falta.py", "pattern": "^x", "note": "Lo que falta"}],
             "sections": [{"title": "Pedido", "items": ["Arreglar el cobro"]}]},
            {"id": "db", "view": "Sistema", "type": "database", "title": "Libro mayor", "summary": "Guarda los cobros."}],
            "edges": [{"from": "api", "to": "db", "label": "escribe", "kind": "write"}],
            "cards": [{"id": "c1", "q": "¿Dónde viven los cobros?", "a": "En el libro mayor.", "piece": "api"}],
            "risks": [{"id": "r1", "title": "Sin respaldo", "severity": "high", "why": "Un cobro se puede perder.", "mitigation": "Réplica nocturna.", "nodes": ["api"], "evidence": "verified"}],
            "decisions": [{"id": "d1", "title": "Cobrar por lote", "rejected": "Uno por uno.", "cost": "Más latencia.", "source": "reunión del lunes", "doc": "El texto pide uno por uno.",
                           "evidence": "read", "status": "replaced", "replaced_by": "d2", **why},
                          {"id": "d2", "title": "Cobrar en línea", "evidence": "deduced", **why}]}
        self.write(source)
        pieces.build(str(self.root), accept=False)
        (repo / "src" / "pagos.py").write_text("def cobrar():\n    return 2\n")  # the code under the first anchor changes after it was accepted
        (self.root / "screens-src" / "api.html").write_text("<h2>Datos</h2><h2>Puntos críticos</h2><span>Por qué:</span>")  # the page an older build left
        written = (self.root / "pieces.json").read_text()
        pieces.build(str(self.root), accept=False)

        page = (self.root / "screens-src" / "api.html").read_text()
        body = page[page.index("<div class='c'>"):]  # the style block before it is not text of the page
        self.assertEqual(re.findall(r"<h2>(.*?)</h2>", body), ["What this page has", "Facts", "Pedido", "Critical points", "Decisions", "Code", "Connections", "Questions answered here"])
        for fixed in ("severity high", "<span>What contains it:</span>", "<span>Why:</span>", "<span>Rejected:</span>", "<span>Cost:</span>", "<span>Source:</span>",
                      "<span class='warn'>The document says otherwise:</span>", "replaced by Cobrar en línea", "code not found", "code changed",
                      "checked against the code", "read earlier, not checked again", "deduced, not checked"):
            self.assertIn(fixed, body)
        for spanish in ("Datos", "Puntos críticos", "Decisiones", "Código", "Conexiones", "Preguntas que", "Por qué", "Se descartó", "A cambio de", "De dónde", "otra cosa", "Qué lo contiene",
                        "gravedad", "reemplazada", "confirmada", "no encontrado", "el código cambió", "comprobado", "leído", "deducido"):
            self.assertNotIn(spanish, body)
        for written_by_the_author in ("Pasarela de pagos", "Cobra al cliente.", "Lenguaje", "Pedido", "Arreglar el cobro", "El cobro", "Sin respaldo", "Un cobro se puede perder.", "Réplica nocturna.",
                                      "Cobrar por lote", "Uno por uno.", "Más latencia.", "reunión del lunes", "El texto pide uno por uno.", "¿Dónde viven los cobros?", "En el libro mayor.", "Libro mayor", "escribe"):
            self.assertIn(written_by_the_author, body)
        self.assertEqual((self.root / "pieces.json").read_text(), written)
        built = json.loads((self.root / "map.json").read_text())
        screens = {s["id"]: s for s in built["screens"]}
        self.assertEqual({id: (s["title"], s["description"]) for id, s in screens.items()}, {"api": ("Pasarela de pagos", "Cobra al cliente."), "db": ("Libro mayor", "Guarda los cobros.")})
        self.assertEqual({f["title"] for f in built["flows"]}, {"Sistema"})

    def built_pages(self, source, name):
        """Builds `source` in its own map folder and returns the page text of each piece, by id."""
        root = Path(self.tmp.name) / name
        flowmap.init(root, title="Example", platform="web")
        (root / "pieces.json").write_text(json.dumps(source))
        pieces.build(str(root), accept=False)
        return {node["id"]: (root / "screens-src" / f"{node['id']}.html").read_text() for node in source["nodes"]}

    def built_depth(self, source, name):
        """Builds `source` in its own map folder and returns `meta.depth` of each piece as map.json records it, by id; a piece that records none is not in the result."""
        root = Path(self.tmp.name) / name
        flowmap.init(root, title="Example", platform="web")
        (root / "pieces.json").write_text(json.dumps(source))
        pieces.build(str(root), accept=False)
        built = json.loads((root / "map.json").read_text())
        return {s["id"]: s["meta"]["depth"] for s in built["screens"] if "depth" in s.get("meta", {})}

    @staticmethod
    def sequence_of(page):
        """What the Sequence section of a page draws: (columns [(id, x, title)], arrows [(n, from, to, y, text)]), read from the svg; None when the page has no `<h2>Sequence</h2>`."""
        if "<h2>Sequence</h2>" not in page: return None
        svg = re.search(r"<svg[^>]*data-sequence.*?</svg>", page, re.S).group(0)
        words = lambda e: " ".join(" ".join(e.itertext()).split())
        root = ElementTree.fromstring(svg)
        columns = [(e.get("data-column"), float(e.get("data-x")), words(e)) for e in root.iter() if e.get("data-column")]
        arrows = [(int(e.get("data-arrow")), e.get("data-from"), e.get("data-to"), float(e.get("data-y")), words(e)) for e in root.iter() if e.get("data-arrow")]
        return columns, arrows

    @staticmethod
    def checklist_of(page):
        """What «What this page has» lists, as [(part, text, amber)] in page order, read from its `<li data-part=…>` lines; None when the page has no such section."""
        found = re.search(r"<h2>What this page has</h2>(<ul.*?</ul>)", page, re.S)
        if not found: return None
        return [(li.get("data-part"), " ".join(" ".join(li.itertext()).split()), "warn" in (li.get("class") or "").split())
                for li in ElementTree.fromstring(found.group(1)).iter("li")]

    @staticmethod
    def model_of(page):
        """What the Data model section of a page draws: [(name, [field], (x, y, width, height))], one for each box, read from the svg; None when the page has no `<h2>Data model</h2>`."""
        if "<h2>Data model</h2>" not in page: return None
        svg = re.search(r"<svg[^>]*data-model.*?</svg>", page, re.S).group(0)
        words = lambda e: " ".join(" ".join(e.itertext()).split())
        boxes = []
        for g in ElementTree.fromstring(svg).iter("{http://www.w3.org/2000/svg}g"):
            if g.get("data-entity") is None: continue
            name = next(words(e) for e in g.iter() if e.get("data-name") is not None)
            boxes.append((name, [words(e) for e in g.iter() if e.get("data-field") is not None], tuple(float(g.get(k)) for k in ("data-x", "data-y", "data-w", "data-h"))))
        return boxes

    @staticmethod
    def table_of(page):
        """What the Decision table section of a page shows: (question, [{cell: text}], all-cases line) with one dict for each `<tr data-case=…>`, its cells named by `data-cell`
        (`when`, `result`, `note`, `evidence`), and the text of `<p data-all-evidence>` (None when the table has no such line); None when the page has no `<h2>Decision table</h2>`.
        A cell that is in the markup and has no text is kept, with the text ""."""
        if "<h2>Decision table</h2>" not in page: return None
        class Reader(HTMLParser):
            def __init__(self):
                super().__init__()
                self.question, self.rows, self.into, self.all_evidence = "", [], None, None
            def handle_starttag(self, tag, attrs):
                found = dict(attrs)
                if "data-question" in found: self.into = "question"
                elif "data-all-evidence" in found: self.into = "all_evidence"; self.all_evidence = ""
                elif "data-case" in found: self.rows.append({})
                elif "data-cell" in found: self.into = found["data-cell"]; self.rows[-1][self.into] = ""
            def handle_endtag(self, tag):
                if tag in ("p", "td"): self.into = None
            def handle_data(self, data):
                if self.into == "question": self.question += data
                elif self.into == "all_evidence": self.all_evidence += data
                elif self.into: self.rows[-1][self.into] += data
        reader = Reader()
        reader.feed(page.split("<h2>Decision table</h2>")[1].split("</table>")[0])
        all_evidence = " ".join(reader.all_evidence.split()) if reader.all_evidence is not None else None
        return " ".join(reader.question.split()), [{cell: " ".join(text.split()) for cell, text in row.items()} for row in reader.rows], all_evidence

    @staticmethod
    def access_of(page):
        """What «Who writes and reads it» lists: {"writers": [(piece id or None, text)], "readers": [...]}, read from its `<ul data-role=…>` lists; None when the page has no such section.
        A list that says nobody is there has one item with no piece id."""
        found = re.search(r"<h2>Who writes and reads it</h2>((?:<p>.*?</p>|<ul .*?</ul>)+)", page, re.S)
        if not found: return None
        words = lambda e: " ".join(" ".join(e.itertext()).split())
        return {ul.get("data-role"): [(li.get("data-piece"), words(li)) for li in ul.iter("li")] for ul in ElementTree.fromstring("<div>" + found.group(1) + "</div>").iter("ul")}

    LIFE_CYCLE = {
        "states": ["queued", "running", "scoring", "saved", "retrying", 'cancelled <by "user">'],
        "transitions": [
            {"from": "queued", "to": "running", "on": "worker picks it up"},
            {"from": "running", "to": "scoring", "on": "all steps done"},
            {"from": "scoring", "to": "saved", "on": "scores written"},
            {"from": "running", "to": "retrying", "on": "a step fails"},
            {"from": "retrying", "to": "running", "on": "retry, at most 3"},  # closes a loop with 4: it does not count for the layers
            {"from": "running", "to": "running", "on": "heartbeat"},  # to itself
            {"from": "queued", "to": 'cancelled <by "user">', "on": 'user says "stop" & leaves'},
            {"from": "running", "to": "saved", "on": "forced save"},  # skips a layer
            {"from": "saved", "to": "queued", "on": "reopened"},  # back to the start
        ],
    }

    def life_cycle_source(self):
        """The story api → db, with the life cycle LIFE_CYCLE on the page of `api` (a service that also has facts, so its sections have an order)."""
        source = self.story_source([story_step()])
        return {**source, "nodes": [{**source["nodes"][0], "facts": [{"k": "Table", "v": "orders"}], **self.LIFE_CYCLE}, source["nodes"][1]]}

    @staticmethod
    def states_of(page):
        """What the States section of a page draws, read from the svg; None when the page has no `<h2>States</h2>`.
        (states [(name, layer, is_start, (x, y, w, h))], arrows [(n, from, to, (first point, last point) of its path, trigger text)]).
        The path of an arrow is made of absolute `M`, `H` and `V` commands only."""
        if "<h2>States</h2>" not in page: return None
        svg = re.search(r"<svg[^>]*data-states.*?</svg>", page, re.S).group(0)
        words = lambda e: " ".join(" ".join(e.itertext()).split())
        def ends(d):
            tokens, i, first, x, y = re.findall(r"[MHV]|-?\d+(?:\.\d+)?", d), 0, None, None, None
            while i < len(tokens):
                if tokens[i] == "M": x, y, i = float(tokens[i + 1]), float(tokens[i + 2]), i + 3; first = (x, y)
                elif tokens[i] == "H": x, i = float(tokens[i + 1]), i + 2
                else: y, i = float(tokens[i + 1]), i + 2
            return first, (x, y)
        states, arrows = [], []
        for g in ElementTree.fromstring(svg).iter():
            if g.get("data-state") is not None:
                name = next(words(e) for e in g.iter() if e.get("data-name") is not None)
                states.append((name, int(g.get("data-layer")), g.get("data-start") == "true", tuple(float(g.get(k)) for k in ("data-x", "data-y", "data-w", "data-h"))))
                assert name == g.get("data-state"), (name, g.get("data-state"))
            elif g.get("data-transition") is not None:
                d = next(e.get("d") for e in g.iter() if e.get("data-line") is not None)
                arrows.append((int(g.get("data-transition")), g.get("data-from"), g.get("data-to"), ends(d), next(words(e) for e in g.iter() if e.get("data-trigger") is not None)))
        return states, arrows

    def test_a_piece_page_draws_one_box_for_each_state_and_one_arrow_for_each_transition_with_its_trigger_in_layers_by_the_longest_chain_where_a_loop_does_not_count(self):
        source = self.life_cycle_source()
        page = self.built_pages(source, "states")["api"]
        drawn = self.states_of(page)
        self.assertIsNotNone(drawn, "the page of api has no <h2>States</h2>")
        states, arrows = drawn
        self.assertEqual([s[0] for s in states], self.LIFE_CYCLE["states"])  # one box for each state, in the order of the list
        # worked out by hand: queued starts; retrying → running closes a loop and running → saved skips scoring, so neither moves a state
        self.assertEqual({s[0]: s[1] for s in states}, {"queued": 0, "running": 1, 'cancelled <by "user">': 1, "scoring": 2, "retrying": 2, "saved": 3})
        self.assertEqual([s[0] for s in states if s[2]], ["queued"])  # only the first state is the start
        xs = {layer: {s[3][0] for s in states if s[1] == layer} for layer in range(4)}
        self.assertTrue(all(len(x) == 1 for x in xs.values()), xs)  # a layer is a column
        columns = [next(iter(xs[layer])) for layer in range(4)]
        self.assertEqual(columns, sorted(set(columns)))  # left to right as the layers grow, each in its own place
        boxes = [s[3] for s in states]
        for i, (x, y, w, h) in enumerate(boxes):
            for x2, y2, w2, h2 in boxes[i + 1:]:
                self.assertTrue(x + w <= x2 or x2 + w2 <= x or y + h <= y2 or y2 + h2 <= y, f"two boxes overlap: {(x, y, w, h)} {(x2, y2, w2, h2)}")
        self.assertEqual([(a[0], a[1], a[2], a[4]) for a in arrows], [(n, t["from"], t["to"], t["on"]) for n, t in enumerate(self.LIFE_CYCLE["transitions"], 1)])  # one arrow for each transition, in order, each with its trigger
        box_of = {s[0]: s[3] for s in states}
        def on_edge(point, box, eps=0.5):
            (px, py), (x, y, w, h) = point, box
            inside_x, inside_y = x - eps <= px <= x + w + eps, y - eps <= py <= y + h + eps
            return (inside_y and (abs(px - x) <= eps or abs(px - x - w) <= eps)) or (inside_x and (abs(py - y) <= eps or abs(py - y - h) <= eps))
        for n, origin, target, (first, last), _ in arrows:
            self.assertTrue(on_edge(first, box_of[origin]), f"arrow {n} does not start on the edge of {origin}")
            self.assertTrue(on_edge(last, box_of[target]), f"arrow {n} does not end on the edge of {target}")
        self.assertNotIn("<by ", page)  # a name and a trigger are text, never markup
        self.assertIn("id='zoom'", page)  # a click on the drawing enlarges it, as it does on the Sequence
        order = [page.index(text) for text in ("class='lead'", "What this page has", "<h2>Facts</h2>", "<h2>States</h2>", "<h2>Sequence</h2>")]
        self.assertEqual(order, sorted(order))
        self.assertEqual([part for part, _, _ in self.checklist_of(page)], ["summary", "facts", "code", "sequence"])  # a life cycle is optional: it adds no line

    def test_the_same_source_gives_the_same_states_drawing_twice_and_a_piece_with_no_states_or_a_session_map_has_no_states_section_and_states_with_no_transitions_are_only_boxes(self):
        source = self.life_cycle_source()
        first, again = self.built_pages(source, "states-first"), self.built_pages(source, "states-again")
        self.assertIsNotNone(self.states_of(first["api"]))  # the sameness below is of a page that has a drawing
        self.assertEqual(first, again)
        arrows = {(n, origin, target) for n, origin, target, _, _ in self.states_of(first["api"])[1]}
        self.assertTrue({(6, "running", "running"), (4, "running", "retrying"), (5, "retrying", "running")} <= arrows)  # a transition to itself, and both directions between a pair (transitions 4 and 5 of LIFE_CYCLE)

        story = self.story_source([story_step()])
        def api(**fields): return {**story, "nodes": [{**story["nodes"][0], **fields}, story["nodes"][1]]}
        session = {**source, "session": {"cwd": "/work", "day": "2026-12-03"}}
        for name, built, piece_id in (("no states", self.built_pages(api(), "states-none"), "api"),
                                      ("empty lists", self.built_pages(api(states=[], transitions=[]), "states-empty"), "api"),
                                      ("a session map", self.built_pages(session, "states-session"), "api"),
                                      ("a piece of the evals example", self.built_pages(example("evals-story"), "states-evals"), "runner")):
            with self.subTest(name):
                self.assertNotIn("<h2>States</h2>", built[piece_id])
                self.assertNotIn("data-states", built[piece_id])

        only_states = self.states_of(self.built_pages(api(states=["queued", "running"]), "states-only")["api"])
        self.assertIsNotNone(only_states, "states with no transitions have no <h2>States</h2>")
        self.assertEqual(([s[0] for s in only_states[0]], only_states[1]), (["queued", "running"], []))

    def test_a_piece_page_lists_under_its_summary_a_line_for_each_part_its_type_must_have_marking_a_missing_part_in_amber_and_a_present_one_not_and_asks_for_no_sequence_when_the_map_has_no_story(self):
        present = lambda part, label=None: (part, f"{label or part} · present", False)
        missing = lambda part, label=None: (part, f"{label or part} · missing", True)
        facts, code = [{"k": "Tables", "v": "orders"}], [{"path": "a.py", "pattern": "^x"}]
        def piece(id, type, **fields): return {"id": id, "view": "System", "type": type, "title": id, "summary": f"The {id}.", **fields}
        nodes = [piece("api", "service", facts=facts, code=code), piece("db", "database"), piece("sampler", "service"), piece("ext", "external", facts=facts),
                 piece("person", "actor"), piece("memo", "note"), piece("ledger", "database", entities=[{"name": "orders", "fields": ["id · uuid"]}])]
        table = {"question": "May the session count?", "cases": [{"when": "evals is off", "result": "refuse"}]}
        nodes += [piece("policy", "rule", facts=facts, code=code, table=table), piece("gate", "rule")]
        with_story = {**self.story_source([story_step()]), "nodes": [{**n, "no_diagram": NO_DIAGRAM} if n["id"] in ("sampler", "person") else n for n in nodes]}  # the story is api → db: only those two have a sequence
        without_story = {**SOURCE, "nodes": nodes}
        cases = [
            ("a service that has everything, and a sequence", with_story, "api", [present("summary"), present("facts"), present("code"), present("sequence")]),
            ("a data store: its facts are what it stores; it needs no sequence even when the story names it", with_story, "db", [present("summary"), missing("facts", "what it stores"), missing("model", "data model"), missing("code")]),
            ("a data store that lists its entities has its data model", with_story, "ledger", [present("summary"), missing("facts", "what it stores"), present("model", "data model"), missing("code")]),
            ("a service the story does not name", with_story, "sampler", [present("summary"), missing("facts"), missing("code"), missing("sequence")]),
            ("an external system: no code, no sequence", with_story, "ext", [present("summary"), present("facts")]),
            ("an actor the story does not name", with_story, "person", [present("summary"), missing("sequence")]),
            ("a note: its summary only", with_story, "memo", [present("summary")]),
            ("a service with no story on the map: no sequence is asked", without_story, "api", [present("summary"), present("facts"), present("code")]),
            ("a service with nothing but a summary and no story on the map", without_story, "sampler", [present("summary"), missing("facts"), missing("code")]),
            ("an actor with no story on the map", without_story, "person", [present("summary")]),
            ("a rule that has a table: its last part is the decision table, and it needs no sequence even when the story is on the map", with_story, "policy", [present("summary"), present("facts"), present("code"), present("table", "decision table")]),
            ("a rule with nothing but a summary", with_story, "gate", [present("summary"), missing("facts"), missing("code"), missing("table", "decision table")]),
            ("a rule with no story on the map", without_story, "gate", [present("summary"), missing("facts"), missing("code"), missing("table", "decision table")]),
        ]
        pages = {}
        for name, source, piece_id, expected in cases:
            with self.subTest(name):
                key = id(source)
                if key not in pages: pages[key] = self.built_pages(source, f"checklist-{len(pages)}")
                self.assertEqual(self.checklist_of(pages[key][piece_id]), expected)
        page = pages[id(with_story)]["api"]
        self.assertLess(page.index("class='lead'"), page.index("What this page has"))
        self.assertLess(page.index("What this page has"), page.index("<h2>Facts</h2>"))  # right under the summary, above the sections that were already there

    def test_a_part_the_source_lists_as_deduced_reads_deduced_in_amber_on_its_line_and_stays_on_the_page_and_a_deduced_part_that_is_also_missing_reads_missing(self):
        facts, code = [{"k": "Tables", "v": "ledger rows"}], [{"path": "a.py", "pattern": "^x"}]
        def piece(id, **fields): return {"id": id, "view": "System", "type": "service", "title": id, "summary": f"The {id}.", **fields}
        source = {**self.story_source([story_step()]), "nodes": [piece("api", facts=facts, code=code, deduced=["facts"]), piece("db", type="database"), piece("sampler", deduced=["facts", "sequence"], no_diagram=NO_DIAGRAM)]}
        pages = self.built_pages(source, "deduced")
        self.assertEqual(self.checklist_of(pages["api"]), [
            ("summary", "summary · present", False), ("facts", "facts · deduced, not checked", True), ("code", "code · present", False), ("sequence", "sequence · present", False)])
        self.assertIn("<h2>Facts</h2>", pages["api"])  # the part itself stays
        self.assertIn("ledger rows", pages["api"])
        self.assertEqual(self.checklist_of(pages["sampler"]), [  # nothing was read, so there is nothing to call deduced
            ("summary", "summary · present", False), ("facts", "facts · missing", True), ("code", "code · missing", True), ("sequence", "sequence · missing", True)])

    def test_a_piece_page_draws_one_column_for_the_piece_and_one_for_each_piece_it_talks_to_in_the_story_and_one_numbered_arrow_per_step_that_names_it_with_its_text_in_story_order(self):
        evals, session = example("evals-story"), example("session-story")
        # worked out from the steps of the examples (EXAMPLE_STORIES of tools/viewer-check.ts): the number is the one of the step in the story, its text has no "N · "
        memo = {"id": "memo", "view": "System", "type": "note", "title": "memo", "summary": "A note."}
        note = {**self.story_source([story_step(piece="memo")]), "nodes": SOURCE["nodes"] + [memo], "edges": SOURCE["edges"] + [{"from": "api", "to": "memo", "label": "writes", "kind": "write"}]}
        cases = [
            (evals, "runner", ["runner", "worker", "replay", "scorers", "store"], [
                (4, "worker", "runner", "The orchestrator starts"), (5, "runner", "replay", "The runner replays"),
                (6, "runner", "scorers", "Every item is scored"), (8, "runner", "store", "The scores are saved")]),  # step 7 (scorers to judge) does not name the runner
            (evals, "gateway", ["gateway", "console", "catalog", "worker"], [
                (1, "console", "gateway", "A person launches the experiment"), (2, "gateway", "catalog", "The dataset is looked up"), (3, "gateway", "worker", "The run is queued")]),
            (evals, "store", ["store", "runner"], [(8, "runner", "store", "The scores are saved")]),  # a data store gets its sequence too
            (session, "claude", ["claude", "tests", "viewer", "repo"], [  # step 1 has no origin: it is not an arrow
                (2, "claude", "tests", "Writes a test that fails"), (3, "claude", "viewer", "Changes the viewer"),
                (5, "tests", "claude", "The test passes"), (6, "claude", "repo", "Saves the change")]),
            (note, "memo", ["memo", "api"], [(1, "api", "memo", "Writes the order")]),  # whatever the type of the piece
        ]
        pages = {}
        for n, (source, piece_id, column_ids, arrows) in enumerate(cases):
            with self.subTest(piece=piece_id):
                key = id(source)
                pages.setdefault(key, self.built_pages(source, f"case-{n}"))
                sequence = self.sequence_of(pages[key][piece_id])
                self.assertIsNotNone(sequence, f"the page of {piece_id} has no <h2>Sequence</h2>")
                columns, drawn = sequence
                titles = {node["id"]: node["title"] for node in source["nodes"]}
                self.assertEqual([(c[0], c[2]) for c in columns], [(c, titles[c]) for c in column_ids])
                self.assertEqual([c[1] for c in columns], sorted(c[1] for c in columns))  # from left to right, each in its own place
                self.assertEqual(len({c[1] for c in columns}), len(columns))
                self.assertEqual([(a[0], a[1], a[2], a[4]) for a in drawn], [(n_, f, t, f"{n_} {text}") for n_, f, t, text in arrows])
                self.assertEqual([a[3] for a in drawn], sorted(a[3] for a in drawn))  # one row under the other, in the order of the story
                self.assertEqual(len({a[3] for a in drawn}), len(drawn))

    def test_the_sequence_of_a_page_can_be_played_by_its_own_script_and_each_arrow_carries_what_travels_while_a_page_with_no_sequence_has_no_player(self):
        evals = example("evals-story")
        pages = self.built_pages(evals, "evals-replay")
        steps = next(t["steps"] for t in evals["walkthroughs"] if t["id"] == evals["story"]["flow"])
        svg = re.search(r"<svg[^>]*data-sequence.*?</svg>", pages["runner"], re.S).group(0)
        carried = {int(n): text for n, text in re.findall(r"data-arrow='(\d+)'[^>]*?data-travels='([^']*)'", svg)}
        expected = {i: s["travels"] for i, s in enumerate(steps, 1) if s.get("travels") and "runner" in (s["piece"], s.get("from"))}
        self.assertEqual(carried, expected)  # what travels is on its arrow, and only on the arrows that have it
        player = "className = 'replay'"  # a line of the script of the player
        self.assertIn(player, pages["runner"])  # the player is in the page, as its own script
        self.assertNotIn(player, pages["sampler"])  # a page with no sequence has no player
        life = {"states": ["queued", "running", "done"], "transitions": [{"from": "queued", "to": "running", "on": "picked"}, {"from": "running", "to": "done", "on": "finished"}]}
        with_states = {**evals, "nodes": [{**n, **life} if n["id"] == "sampler" else n for n in evals["nodes"]]}
        self.assertIn("className = 'replay states'", self.built_pages(with_states, "evals-states")["sampler"])  # the life cycle of a piece is played by its own script too
        self.assertNotIn("className = 'replay states'", pages["sampler"])  # and a page with no states has no such player

    def test_a_piece_page_has_no_sequence_when_no_story_step_names_it_with_an_arrow_or_the_map_has_no_story_or_only_another_walkthrough_and_the_same_source_built_twice_gives_the_same_page(self):
        evals, session = example("evals-story"), example("session-story")
        origin_less = {**self.story_source([story_step(piece="api", **{"from": None})], other_steps=[story_step()]), "nodes": [{**SOURCE["nodes"][0], "no_diagram": NO_DIAGRAM}, SOURCE["nodes"][1]]}
        no_story = {**SOURCE, "walkthroughs": [{"id": "w", "title": "W", "steps": [story_step()]}]}
        for name, source, piece_ids in (("evals", evals, ["sampler"]),  # no step names it
                                        ("session", session, ["person"]),
                                        ("only-an-origin-less-step", origin_less, ["api"]),  # a step with no origin is not an arrow; the other walkthrough is not the story
                                        ("other-walkthrough", origin_less, ["db"]),
                                        ("no-story", no_story, ["api", "db"])):  # a walkthrough that is not the story feeds nothing
            with self.subTest(name):
                pages = self.built_pages(source, f"none-{name}")
                for piece_id in piece_ids:
                    self.assertNotIn("Sequence", pages[piece_id])
                    self.assertNotIn("data-sequence", pages[piece_id])

        first, again = self.built_pages(evals, "evals-first"), self.built_pages(evals, "evals-again")
        self.assertIsNotNone(self.sequence_of(first["runner"]))  # the sameness below is of a page that has a drawing
        self.assertEqual(first, again)

    def test_a_data_store_page_draws_one_box_for_each_entity_it_lists_in_the_given_order_each_with_its_name_and_fields_without_overlap_and_escaped_and_a_store_that_lists_none_has_no_data_model_section(self):
        long_field = "email · text · unique, and a note about it that keeps going past any sensible width of a box"
        entities = [{"name": "orders", "fields": ["id · uuid", "total · numeric"]}, {"name": 'a<b> & "c"', "fields": []},
                    {"name": "customers", "fields": [long_field]}, {"name": "audit", "fields": ["at · timestamp"]}]  # not in alphabetical order: the order is the one the author gave
        with_model = {**self.story_source([story_step()]), "nodes": [SOURCE["nodes"][0], {**SOURCE["nodes"][1], "facts": [{"k": "Tables", "v": "orders"}], "entities": entities}]}
        page = self.built_pages(with_model, "model")["db"]
        boxes = self.model_of(page)
        self.assertIsNotNone(boxes, "the page of the store has no <h2>Data model</h2>")
        self.assertEqual([(name, fields) for name, fields, _ in boxes], [(e["name"], e["fields"]) for e in entities])
        places = [place for _, _, place in boxes]
        for i, (x, y, w, h) in enumerate(places):
            for x2, y2, w2, h2 in places[i + 1:]:
                self.assertTrue(x + w <= x2 or x2 + w2 <= x or y + h <= y2 or y2 + h2 <= y, f"two boxes overlap: {(x, y, w, h)} {(x2, y2, w2, h2)}")
        self.assertEqual(sorted(range(len(places)), key=lambda i: (places[i][1], places[i][0])), list(range(len(places))))  # row by row, left to right, in the given order
        self.assertIn("id='zoom'", page)  # a click on the drawing enlarges it, as it does on the Sequence
        self.assertEqual(self.built_pages(with_model, "model-again")["db"], page)
        order = [page.index(text) for text in ("class='lead'", "What this page has", "<h2>Facts</h2>", "<h2>Data model</h2>", "<h2>Who writes and reads it</h2>", "<h2>Sequence</h2>", "<h2>Connections</h2>")]
        self.assertEqual(order, sorted(order))

        plain = self.built_pages(SOURCE, "no-model")["db"]
        self.assertNotIn("<h2>Data model</h2>", plain)
        self.assertNotIn("data-model", plain)

    def test_a_data_store_page_lists_who_writes_it_and_who_reads_it_whichever_way_the_read_arrow_points_with_the_label_of_the_first_arrow_of_each_piece_leaves_out_other_arrows_and_the_store_itself_and_says_so_when_nobody_writes_or_reads_it(self):
        nobody = [(None, "Nobody writes it.")], [(None, "Nobody reads it.")]
        pieces_ = [extra_piece(id, "service") for id in ("worker", "report", "auditor", "dashboard", "exporter")] + [extra_piece("lonely", "database")]
        edges = [{"from": "worker", "to": "db", "label": "retries failed saves", "kind": "write"}, {"from": "db", "to": "report", "label": "reads the totals", "kind": "read"},
                 {"from": "auditor", "to": "db", "label": "inspects", "kind": "call"}, {"from": "dashboard", "to": "db", "label": "looks at it", "kind": "read"},  # a read arrow counts whichever way it points
                 {"from": "exporter", "to": "db", "label": "exports nightly", "kind": "read"}, {"from": "db", "to": "exporter", "label": "feeds the export", "kind": "read"},
                 {"from": "report", "to": "db", "label": "counts rows", "kind": "read"},  # report and exporter are joined both ways: listed once, with the first arrow
                 {"from": "db", "to": "db", "label": "compacts itself", "kind": "read"}]  # the store is not its own reader
        mixed = {**SOURCE, "nodes": SOURCE["nodes"] + pieces_, "edges": SOURCE["edges"] + edges}
        evals = self.built_pages(example("evals-story"), "access-evals")
        pages = self.built_pages(mixed, "access-mixed")
        cases = [
            ("the real results store of the evals example: two writers, no reader", evals["store"], [("runner", "Experiment runner saves the scores"), ("sampler", "Daily sampler creates samples")], nobody[1]),
            ("a store with writers, readers whichever way their arrows point, a piece joined both ways, and arrows that do not count", pages["db"], [("api", "api writes"), ("worker", "worker retries failed saves")],
             [("report", "report reads the totals"), ("dashboard", "dashboard looks at it"), ("exporter", "exporter exports nightly")]),
            ("a store nobody writes or reads", pages["lonely"], *nobody),
        ]
        for name, page, writers, readers in cases:
            with self.subTest(name):
                self.assertEqual(self.access_of(page), {"writers": writers, "readers": readers})
        self.assertIsNone(self.access_of(pages["api"]))  # only a data store has the section

    def test_a_rule_page_draws_a_decision_table_with_its_question_and_one_row_for_each_case_in_the_given_order_with_the_note_and_evidence_only_where_given_and_the_evidence_said_once_under_the_question_when_every_case_agrees_escaped_and_the_same_source_gives_the_same_page_and_a_piece_with_no_table_or_a_session_map_has_no_decision_table_section(self):
        cases = [{"when": "the institution has evals off", "result": "refuse the session"},  # not in alphabetical order: the order is the one the author gave
                 {"when": "the flag is on and the session is fresh", "result": "accept it as a sample", "note": "checked on every call", "evidence": "verified"},
                 {"when": 'a<script>x</script> & "b"', "result": "<i>ignore</i>", "note": "n & m", "evidence": "deduced"},
                 {"when": "the flag is on and the session is older than a day", "result": "ask again", "evidence": "read"}]
        question = "May the session count as a sample?"
        policy = extra_piece("policy", "rule", facts=[{"k": "Flag", "v": "evalsUse"}], table={"question": question, "cases": cases}, **self.LIFE_CYCLE)
        plain = extra_piece("plain", "rule", table={"question": "Is it on?", "cases": [{"when": "yes", "result": "run"}, {"when": "no", "result": "skip", "note": "silently"}]})
        source = self.story_source([story_step()])
        sure = extra_piece("sure", "rule", table={"question": "Is the cache warm?", "cases": [{"when": "yes", "result": "serve it", "evidence": "read"},
                                                                                          {"when": "no", "result": "rebuild", "note": "slow", "evidence": "read"}]})
        some = extra_piece("some", "rule", table={"question": "Is it paid?", "cases": [{"when": "yes", "result": "ship", "evidence": "verified"}, {"when": "no", "result": "hold"},
                                                                                     {"when": "refunded", "result": "cancel", "evidence": "verified"}]})
        source = {**source, "nodes": source["nodes"] + [policy, plain, sure, some, extra_piece("bare", "rule")]}
        pages = self.built_pages(source, "rule")
        said =lambda row: {cell: text for cell, text in row.items() if text}  # a column that a case leaves empty may be there or not
        self.assertEqual(self.table_of(pages["policy"])[0], question)
        self.assertEqual([said(row) for row in self.table_of(pages["policy"])[1]], [
            {"when": "the institution has evals off", "result": "refuse the session"},
            {"when": "the flag is on and the session is fresh", "result": "accept it as a sample", "note": "checked on every call", "evidence": "checked against the code"},
            {"when": 'a<script>x</script> & "b"', "result": "<i>ignore</i>", "note": "n & m", "evidence": "deduced, not checked"},
            {"when": "the flag is on and the session is older than a day", "result": "ask again", "evidence": "read earlier, not checked again"}])
        self.assertNotIn("<script>x</script>", pages["policy"])  # every text is escaped
        self.assertNotIn("<i>ignore</i>", pages["policy"])
        order = [pages["policy"].index(text) for text in ("class='lead'", "What this page has", "<h2>Facts</h2>", "<h2>Decision table</h2>", "<h2>States</h2>")]
        self.assertEqual(order, sorted(order))
        columns = lambda page: {cell for row in self.table_of(page)[1] for cell in row}
        self.assertEqual(columns(pages["policy"]), {"when", "result", "note", "evidence"})
        self.assertEqual(columns(pages["plain"]), {"when", "result", "note"})  # no case has an evidence word: no evidence column
        sure_line = lambda page: self.table_of(page)[2]
        self.assertEqual(columns(pages["sure"]), {"when", "result", "note"})  # every case has the same word: it is said once, not in a column
        self.assertEqual(sure_line(pages["sure"]), "All cases: read earlier, not checked again")
        self.assertEqual(columns(pages["some"]), {"when", "result", "evidence"})  # only some cases have a word, even if they agree: the column stays
        self.assertEqual([row.get("evidence") for row in self.table_of(pages["some"])[1]], ["checked against the code", "", "checked against the code"])
        for name in ("policy", "plain", "some"):
            self.assertIsNone(sure_line(pages[name]), name)  # words that differ, no word, or a missing one: no line
        self.assertEqual(self.built_pages(source, "rule-again"), pages)

        session = self.built_pages({**source, "session": {"cwd": "/work", "day": "2026-12-03"}}, "rule-session")
        for name, page in (("a rule with no table", pages["bare"]), ("a service", pages["api"]), ("a rule on a session map", session["policy"])):
            with self.subTest(name):
                self.assertNotIn("<h2>Decision table</h2>", page)
                self.assertNotIn("data-decision", page)

    def test_a_piece_records_the_generated_diagrams_of_its_page_in_the_order_sequence_model_states_table_empty_when_none_a_note_or_external_that_draws_none_records_nothing_the_same_source_gives_the_same_list_and_a_session_map_records_none(self):
        # worked out by hand from the story below (api → db, api → policy); the order is not the one of the page, which draws model, table, states, sequence
        expected = {
            "api": ["sequence", "states"],  # a service the story names, with a life cycle
            "db": ["sequence", "model", "states"],  # a database with entities, in the story, with a life cycle
            "policy": ["sequence", "states", "table"],  # a rule with a table, in the story, with a life cycle
            "tabled": ["table"],  # a rule with a table that no step names
            "ledger": [],  # a database with no entities: "Who writes and reads it" is a list, not a diagram
            "plain": [],  # a service that says why it has no diagram
            "person": [],  # an actor that says why it has no diagram
            "memo-states": ["states"],  # a note whose page draws a diagram records it
        }
        source = self.story_source([story_step(), story_step(piece="policy")])
        entities = [{"name": "orders", "fields": ["id · uuid"]}]
        nodes = [{**source["nodes"][0], **self.LIFE_CYCLE}, {**source["nodes"][1], "entities": entities, **self.LIFE_CYCLE},
                 extra_piece("policy", "rule", table={"question": "May it run?", "cases": [{"when": "yes", "result": "run"}]}, **self.LIFE_CYCLE),
                 extra_piece("tabled", "rule", table={"question": "Is it on?", "cases": [{"when": "no", "result": "skip"}]}),
                 extra_piece("ledger", "database"), extra_piece("plain", "service", no_diagram=NO_DIAGRAM), extra_piece("person", "actor", no_diagram=NO_DIAGRAM),
                 extra_piece("memo", "note"), extra_piece("outside", "external"), extra_piece("memo-states", "note", **self.LIFE_CYCLE)]
        source = {**source, "nodes": nodes, "edges": SOURCE["edges"] + [{"from": "api", "to": "policy", "label": "asks", "kind": "call"}, {"from": "api", "to": "ledger", "label": "writes", "kind": "write"}]}
        first = self.built_depth(source, "depth-first")
        self.assertEqual(first, expected)  # "memo" and "outside" are not in it: a note and an external system that draw none record nothing
        self.assertEqual(self.built_depth(source, "depth-again"), first)
        self.assertEqual(self.built_depth({**source, "session": {"cwd": "/work", "day": "2026-12-03"}}, "depth-session"), {})

    @unittest.skipIf(resource is None, "needs the resource module to make a write fail midway")
    def test_saving_map_json_and_pieces_json_is_atomic_a_failed_write_leaves_the_old_file_and_no_temp_file(self):
        writers = [("map.json", lambda path, data: flowmap._save(path.parent, data), '{\n  "k": "é"\n}\n'),
                   ("pieces.json", lambda path, data: pieces._write_json(str(path), data, 1), '{\n "k": "é"\n}')]
        for name, write, saved in writers:
            with self.subTest(name):
                folder = Path(self.tmp.name) / f"atomic-{name}"
                folder.mkdir()
                path = folder / name
                write(path, {"k": "é"})
                self.assertEqual(path.read_text(encoding="utf-8"), saved)  # the same bytes as before: indent, key order, trailing newline
                with file_size_limit(100), self.assertRaises(OSError):
                    write(path, {"k": ["x" * 50] * 50})
                self.assertEqual(path.read_text(encoding="utf-8"), saved)
                self.assertEqual(os.listdir(folder), [name])

if __name__ == "__main__":
    unittest.main()
