"""Tests for the checkpoints of a map of pieces: findings computed by code from `pieces.json`, and what to revisit after a change."""
import datetime
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import checkpoint  # noqa: E402

TODAY = datetime.date(2026, 6, 15)
FRESH = "2026-06-10"


def node(id, **more): return {"id": id, "view": "v", "type": "service", "title": id, "summary": "s", "confirmed": FRESH, **more}
def item(id, title=None, **more): return {"id": id, "title": title or id, "why": "w", "nodes": ["session"], "confirmed": FRESH, **more}
def edge(a, b): return {"from": a, "to": b, "label": "l", "kind": "call"}


def source(nodes=(), edges=(), decisions=(), risks=()):
    return {"title": "t", "nodes": [node("session"), *nodes], "edges": list(edges), "decisions": list(decisions), "risks": list(risks)}


class CheckpointTest(unittest.TestCase):
    def test_findings_names_each_weak_spot_of_a_map_by_a_stable_id_and_is_empty_for_a_healthy_map(self):
        linked = [node("a"), node("b")]
        ring = [edge("session", "a"), edge("session", "b")]
        old, older = "2026-05-15", "2026-01-01"  # 31 days and five months before TODAY
        rows = [
            ("a healthy map", source(linked, ring, [item("d1")], [item("r1")]), []),
            ("a day count of 30 is not stale and 31 is, in a node, a decision and a risk",
             source([*linked, node("n31", confirmed=old)], [*ring, edge("session", "n31")],
                    [item("d30", confirmed="2026-05-16"), item("d31", confirmed=old)], [item("r31", confirmed=old)]),
             ["stale:decisions:d31", "stale:nodes:n31", "stale:risks:r31"]),
            ("done, outdated and replaced items and a date in the future are never stale",
             source([*linked, node("n-done", status="done", confirmed=older)], [*ring, edge("session", "n-done")],
                    [item("d-done", status="done", confirmed=older), item("d-out", status="outdated", confirmed=older),
                     item("d-rep", status="replaced", replaced_by="d-done", confirmed=older), item("d-future", confirmed="2027-01-01")],
                    [item("r-out", status="outdated", confirmed=older)]),
             []),
            ("an item with no confirmed date is undated",
             source([*linked, {k: v for k, v in node("n-nodate").items() if k != "confirmed"}], [*ring, edge("session", "n-nodate")],
                    [{k: v for k, v in item("d-nodate").items() if k != "confirmed"}], [{k: v for k, v in item("r-nodate").items() if k != "confirmed"}]),
             ["undated:decisions:d-nodate", "undated:nodes:n-nodate", "undated:risks:r-nodate"]),
            ("a title that differs only by case, punctuation and spaces repeats, one finding for each extra item; only active items count and only inside one list",
             source(linked, ring,
                    [item("d1", "Use Postgres"), item("d2", "use postgres!"), item("d3", "  Use   Postgres "), item("d4", "Use Postgres", status="replaced"),
                     item("d5", "Use Postgres", status="done"), item("d6", "Use Postgres", status="outdated")],
                    [item("r1", "Use Postgres")]),
             ["duplicate:decisions:d2", "duplicate:decisions:d3"]),
            ("a node with no edge is an orphan, except session, resumen and notes, and one that is only the end of an edge is not",
             source([*linked, node("resumen"), node("a-note", type="note"), node("lone"), node("joined")], [*ring, edge("session", "joined")]),
             ["orphan:nodes:lone"]),
            ("a node on four of five edges is a hub",
             source([node("hubx"), node("c"), node("d"), *linked], [edge("hubx", "a"), edge("hubx", "b"), edge("hubx", "c"), edge("d", "hubx"), edge("a", "b")]),
             ["hub:nodes:hubx"]),
            ("four edges that all touch one node are too few for a hub",
             source([node("hubx"), *linked, node("c")], [edge("hubx", "a"), edge("hubx", "b"), edge("hubx", "c"), edge("hubx", "session")]),
             []),
            ("a node on three of five edges is not a hub",
             source([node("hubx"), node("c"), node("d"), *linked], [edge("hubx", "a"), edge("hubx", "b"), edge("c", "hubx"), edge("a", "c"), edge("b", "d")]),
             []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = checkpoint.findings(given, TODAY)
                self.assertEqual(sorted(f["id"] for f in found), expected)
                for f in found:
                    self.assertEqual(set(f), {"id", "kind", "list", "item", "why"})
                    self.assertEqual(f["id"], f"{f['kind']}:{f['list']}:{f['item']}")
                    self.assertTrue(f["why"])

    def test_review_set_returns_up_to_five_neighbours_of_the_new_or_changed_nodes_oldest_confirmed_first_and_never_the_new_nodes(self):
        before = {"nodes": [node("chg", summary="old words", confirmed="2026-05-01"), node("redated", confirmed="2026-05-01"),
                            node("n-a", confirmed="2026-06-05"), node("n-b", confirmed="2026-06-03"), node("n-r")]}
        after = source(
            [node("chg", summary="new words"), node("redated"), node("new"), node("n-a", confirmed="2026-06-05"), node("n-b", confirmed="2026-06-03"), node("n-r")],
            [edge("chg", "n-a"), edge("n-b", "chg"), edge("chg", "new"), edge("new", "n-a"), edge("redated", "n-r")],
            [item("d-old", nodes=["chg"], confirmed="2026-01-01"), {k: v for k, v in item("d-undated", nodes=["chg"]).items() if k != "confirmed"},
             item("d-new", nodes=["new"], confirmed="2026-03-01"), item("d-red", nodes=["redated"], confirmed="2026-01-01")],
            [item("r-mid", nodes=["chg"], confirmed="2026-04-01")])
        self.assertEqual(checkpoint.review_set(after, before, TODAY), [
            ("decisions", "d-undated"), ("decisions", "d-old"), ("decisions", "d-new"), ("risks", "r-mid"), ("nodes", "n-b")])


if __name__ == "__main__":
    unittest.main()
