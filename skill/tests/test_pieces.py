"""Tests for a map of pieces: `pieces.json` is the source, `flowmap.py pieces` builds the map from it."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402
import pieces  # noqa: E402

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

    def test_a_piece_page_shows_its_uml_diagrams_and_a_missing_or_unsafe_file_is_a_problem(self):
        (self.root / "uml").mkdir()
        (self.root / "uml" / "flow.svg").write_text("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 10 10'><rect width='10' height='10'/></svg>")
        uml = {"title": "Order flow", "kind": "secuencia", "file": "uml/flow.svg", "caption": "Who calls whom."}
        self.write({**SOURCE, "nodes": [{**SOURCE["nodes"][0], "uml": [uml]}, SOURCE["nodes"][1]]})
        pieces.build(str(self.root), accept=False)
        page = (self.root / "screens-src" / "api.html").read_text()
        self.assertIn("Diagramas UML", page)
        self.assertIn("Order flow", page)
        self.assertIn("<svg", page)
        self.assertIn("<script", page)  # the page's own script enlarges a diagram; the SVG itself may hold none
        plain = (self.root / "screens-src" / "db.html").read_text()
        self.assertNotIn("Diagramas UML", plain)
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
        shown = ("Asked", "a1", "a2", "Done", "d1", "Conexiones")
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

    def test_starts_a_map_of_pieces_that_already_builds(self):
        fresh = Path(self.tmp.name) / "fresh"
        pieces.scaffold(str(fresh), "Shop", repo=None)
        self.assertEqual(flowmap.check(fresh), [])
        self.assertEqual(len(json.loads((fresh / "map.json").read_text())["screens"]), 3)
        with self.assertRaises(flowmap.FlowMapError):
            pieces.scaffold(str(fresh), "Shop", repo=None)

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

    def test_a_code_anchor_without_a_pattern_or_with_a_bad_one_is_a_problem_not_a_crash(self):
        for anchors in ([{"path": "a.py"}], [{"path": "a.py", "pattern": "("}], ["a.py"]):
            nodes = [{**n, **({"code": anchors} if n["id"] == "api" else {})} for n in SOURCE["nodes"]]
            self.write({**SOURCE, "nodes": nodes})
            with self.assertRaises(flowmap.FlowMapError) as caught:
                pieces.build(str(self.root), accept=False)
            self.assertIn("code anchor", str(caught.exception))

if __name__ == "__main__":
    unittest.main()
