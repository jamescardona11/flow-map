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

    def test_refuses_a_source_that_names_a_piece_that_does_not_exist(self):
        self.write({**SOURCE, "edges": [{"from": "api", "to": "nowhere"}]})
        with self.assertRaises(flowmap.FlowMapError):
            pieces.build(str(self.root), accept=False)
        self.assertEqual(json.loads((self.root / "map.json").read_text())["screens"], [])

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


if __name__ == "__main__":
    unittest.main()
