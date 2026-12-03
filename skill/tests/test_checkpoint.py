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
    return {"title": "t", "nodes": [node("session"), node("resumen"), *nodes], "edges": list(edges), "decisions": list(decisions), "risks": list(risks)}


class CheckpointTest(unittest.TestCase):
    def test_findings_names_each_weak_spot_of_a_map_by_a_stable_id_and_is_empty_for_a_healthy_map(self):
        linked = [node("a"), node("b")]
        ring = [edge("session", "a"), edge("session", "b")]
        old, older = "2026-05-15", "2026-01-01"  # 31 days and five months before TODAY
        rows = [
            ("a healthy map", source(linked, ring, [item("d1")], [item("r1")]), []),
            ("a day count of 30 is not stale and 31 is, in a node, a decision and a risk",
             source([*linked, node("n31", confirmed=old)], [*ring, edge("session", "n31")],
                    [item("d30", confirmed="2026-05-16", nodes=[]), item("d31", confirmed=old, nodes=[])], [item("r31", confirmed=old, nodes=[])]),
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
             source([*linked, node("a-note", type="note"), node("lone"), node("joined")], [*ring, edge("session", "joined")]),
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

    def test_findings_reports_one_part_when_a_system_map_of_more_than_eight_pieces_that_are_not_notes_names_a_single_part_the_default_included_and_not_for_two_parts_eight_pieces_or_a_session_map(self):
        def piece(id, view=None):  # no view is the default part
            return {k: v for k, v in node(id, **({"view": view} if view else {})).items() if view or k != "view"}
        def system(*nodes): return {"title": "t", "nodes": [node("resumen", type="note"), *nodes], "edges": []}
        default_and_named = [piece(f"p{i}", "Sistema" if i % 2 else None) for i in range(9)]
        eight = [piece(f"p{i}") for i in range(8)]
        notes = [node(f"n{i}", type="note", view="v") for i in range(3)]
        rows = [
            ("nine pieces, some with no view and some naming the default, are one part", system(*default_and_named), ["one-part:nodes:p0"]),
            ("eight pieces and three notes are eight pieces", system(*eight, *notes), []),
            ("nine pieces in two parts", system(*eight[:7], piece("p7", "Data"), piece("p8")), []),
            ("a session map", {**system(*default_and_named), "nodes": [piece("session"), *default_and_named]}, []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = [f for f in checkpoint.findings(given, TODAY) if f["kind"] == "one-part"]
                self.assertEqual([f["id"] for f in found], expected)
                for f in found:
                    self.assertIn("part of the system", f["why"])
                    self.assertIn("group", f["why"])

    def test_findings_reports_long_for_a_text_over_200_characters_of_an_active_item_and_only_in_a_session_map(self):
        ok, over = "x" * 200, "x" * 201
        with_section = source()
        with_section["nodes"][0]["sections"] = [{"title": "Done", "items": ["short", over]}]
        no_session = {"title": "t", "nodes": [node("resumen"), node("a", summary=over)], "edges": [edge("resumen", "a")], "decisions": [], "risks": []}
        rows = [
            ("200 characters are fine in every text field",
             source([node("a", summary=ok)], [edge("session", "a")], [item("d", why=ok, rejected=ok, cost=ok)], [item("r", why=ok, mitigation=ok)]), []),
            ("201 are long in a node summary, in the why, rejected and cost of a decision and in the why and mitigation of a risk",
             source([node("n", summary=over)], [edge("session", "n")],
                    [item("d-why", why=over), item("d-rej", rejected=over), item("d-cost", cost=over)], [item("r-why", why=over), item("r-mit", mitigation=over)]),
             ["long:decisions:d-cost", "long:decisions:d-rej", "long:decisions:d-why", "long:nodes:n", "long:risks:r-mit", "long:risks:r-why"]),
            ("an item of a section of the node session counts", with_section, ["long:nodes:session"]),
            ("a finished item is not asked to be shortened", source([], [], [item("d-done", status="done", why=over)], [item("r-out", status="outdated", why=over)]), []),
            ("a map with no node session is not a live session map", no_session, []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                self.assertEqual(sorted(f["id"] for f in checkpoint.findings(given, TODAY)), expected)
        found = checkpoint.findings(source([node("n", summary="x" * 614)], [edge("session", "n")]), TODAY)
        self.assertEqual(len(found), 1)
        self.assertIn("summary", found[0]["why"])
        self.assertIn("614", found[0]["why"])

    def test_findings_reports_missing_only_for_a_map_with_no_node_session_that_has_nodes_and_no_resumen(self):
        bare = {"title": "t", "nodes": [node("session")], "edges": [], "decisions": [], "risks": []}
        rows = [
            ("a map with only the node session is healthy", bare, []),
            ("a session map with a node besides session needs no resumen: the node session is the summary", {**bare, "nodes": [node("session"), node("a")], "edges": [edge("session", "a")]}, []),
            ("a map that has a resumen", source([node("a")], [edge("session", "a")]), []),
            ("a map with no node session needs a resumen too", {**bare, "nodes": [node("t1"), node("t2")], "edges": [edge("t1", "t2")]}, ["missing:nodes:resumen"]),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = checkpoint.findings(given, TODAY)
                self.assertEqual(sorted(f["id"] for f in found), expected)
                for f in found:
                    self.assertEqual((f["kind"], f["list"], f["item"]), ("missing", "nodes", "resumen"))
                    for words in ("Resumen", "Qué es", "Cómo funciona", "Qué es delicado", "Qué falta"): self.assertIn(words, f["why"])

    def test_findings_reports_untagged_for_an_active_item_with_no_subject_only_when_a_session_map_has_two_subjects(self):
        links = lambda *ids: [edge("session", i) for i in ids]
        no_session = {"title": "t", "edges": [edge("resumen", i) for i in ("x", "y", "z")], "decisions": [], "risks": [],
                      "nodes": [node("resumen"), node("x", tags=["a"]), node("y", tags=["b"]), node("z")]}
        rows = [
            ("with two subjects, an item with no tags or only the mark cambiado is untagged; the first tag that is not cambiado is the subject; finished items, session and resumen are not",
             source([node("nb", tags=["b"]), node("plain"), node("only-changed", tags=["cambiado"]), node("both", tags=["cambiado", "b"])], links("nb", "plain", "only-changed", "both"),
                    [item("d-a", tags=["a"]), item("d-bare"), item("d-done", status="done")], [item("r-bare"), item("r-out", status="outdated")]),
             ["untagged:decisions:d-bare", "untagged:nodes:only-changed", "untagged:nodes:plain", "untagged:risks:r-bare"]),
            ("with one subject nothing is untagged, and cambiado is not a subject",
             source([node("nb", tags=["b"]), node("changed", tags=["cambiado"]), node("plain")], links("nb", "changed", "plain"), [item("d", tags=["b"]), item("bare")]), []),
            ("with no subject nothing is untagged", source([node("plain")], links("plain"), [item("bare")]), []),
            ("a map with no node session is not a live session map", no_session, []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = checkpoint.findings(given, TODAY)
                self.assertEqual(sorted(f["id"] for f in found), expected)
                for f in found: self.assertEqual(f["kind"], "untagged")

    def test_findings_reports_drift_for_an_active_decision_or_risk_whose_named_node_was_confirmed_after_it_and_only_in_a_session_map(self):
        links = lambda *ids: [edge("session", i) for i in ids]
        old = "2026-06-01"  # the nodes are confirmed on FRESH, 2026-06-10
        no_session = {"title": "t", "nodes": [node("resumen"), node("n")], "edges": [edge("resumen", "n")],
                      "decisions": [item("d", nodes=["n"], confirmed=old)], "risks": []}
        rows = [
            ("a decision and a risk that name a node confirmed later drift",
             source([node("n")], links("n"), [item("d", nodes=["n"], confirmed=old)], [item("r", nodes=["n"], confirmed=old)]),
             ["drift:decisions:d", "drift:risks:r"]),
            ("a node confirmed on the same day or before the item is not a drift",
             source([node("n")], links("n"), [item("d-same", nodes=["n"]), item("d-after", nodes=["n"], confirmed="2026-06-12")]), []),
            ("a done, outdated or replaced item is not asked",
             source([node("n")], links("n"), [item("d-done", nodes=["n"], confirmed=old, status="done"), item("d-rep", nodes=["n"], confirmed=old, status="replaced", replaced_by="d-done")],
                    [item("r-out", nodes=["n"], confirmed=old, status="outdated")]), []),
            ("an item with no valid confirmed date is undated, not a drift",
             source([node("n")], links("n"), [{k: v for k, v in item("d-nodate", nodes=["n"]).items() if k != "confirmed"}], [item("r-bad", nodes=["n"], confirmed="2026-13-45")]), []),
            ("a node that does not exist is ignored", source([node("n")], links("n"), [item("d", nodes=["gone"], confirmed=old)]), []),
            ("an item that names two later nodes gives one finding", source([node("n"), node("m")], links("n", "m"), [item("d", nodes=["n", "m"], confirmed=old)]), ["drift:decisions:d"]),
            ("a map with no node session is not a live session map", no_session, []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = [f for f in checkpoint.findings(given, TODAY) if f["kind"] == "drift"]
                self.assertEqual(sorted(f["id"] for f in found), expected)
        found = checkpoint.findings(source([node("n"), node("m", confirmed="2026-06-12")], links("n", "m"), [item("d", nodes=["gone", "m", "n"], confirmed=old)]), TODAY)
        self.assertEqual([f["why"] for f in found if f["kind"] == "drift"],
                         ["node m changed on 2026-06-12 after this was last confirmed on 2026-06-01: is it still true? set status outdated or replaced, or confirm it with today's date"])

    def test_findings_reports_unexplained_once_for_the_largest_thread_of_six_or_more_nodes_with_no_walkthrough_step_and_only_in_a_session_map(self):
        threads = lambda subject, count, tags=True: [node(f"{subject}{i}", **({"tags": [subject]} if tags else {})) for i in range(count)]
        links = lambda nodes: [edge("session", n["id"]) for n in nodes]
        walk = lambda *pieces: {"id": "w", "title": "w", "steps": [{"piece": p, "from": "session", "title": "t", "note": "n"} for p in pieces]}
        build = lambda nodes, walkthroughs=(), **more: {**source(nodes, links(nodes)), "walkthroughs": list(walkthroughs), **more}
        six, five = threads("a", 6), threads("a", 5)
        no_session = {**build(six), "nodes": [n for n in build(six)["nodes"] if n["id"] != "session"]}
        inactive = [node(f"a{i}", tags=["a"], status="done" if i == 0 else "active") for i in range(6)]
        rows = [
            ("a thread of six tagged nodes with no walkthrough gives one finding on its first node", build(six), ["unexplained:nodes:a0"]),
            ("five nodes are too few", build(five), []),
            ("a walkthrough step on one of its nodes clears it", build(six, [walk("a3")]), []),
            ("a step on a node of another thread does not clear it", build(six, [walk("session")]), ["unexplained:nodes:a0"]),
            ("two unexplained threads give one finding, for the larger", build([*threads("a", 6), *threads("b", 7)]), ["unexplained:nodes:b0"]),
            ("a tie goes to the thread that comes first in the map", build([*threads("a", 6), *threads("b", 6)]), ["unexplained:nodes:a0"]),
            ("a larger thread that has a walkthrough leaves the smaller one", build([*threads("a", 6), *threads("b", 7)], [walk("b0")]), ["unexplained:nodes:a0"]),
            ("untagged nodes form one thread", build(threads("x", 6, tags=False)), ["unexplained:nodes:x0"]),
            ("cambiado is not a subject", build([node(f"c{i}", tags=["cambiado"]) for i in range(6)]), ["unexplained:nodes:c0"]),
            ("three walkthroughs hold the limit: no finding", build(six, [walk("session"), walk("resumen"), walk("a-none")]), []),
            ("a map with no node session is not a live session map", no_session, []),
            ("session and resumen are not counted: five untagged nodes plus them would be seven", build(threads("x", 5, tags=False)), []),
            ("an inactive node is not counted", build(inactive), []),
        ]
        for name, given, expected in rows:
            with self.subTest(name):
                found = [f for f in checkpoint.findings(given, TODAY) if f["kind"] == "unexplained"]
                self.assertEqual([f["id"] for f in found], expected)
        found = [f for f in checkpoint.findings(build(six), TODAY) if f["kind"] == "unexplained"]
        self.assertEqual(found[0]["list"], "nodes")
        for words in ("«a»", "6 pieces", "walkthrough", "at most 6 steps", "`piece`", "`from`", "existing edge", "baseline, diagnosis, change, measurement, what is open"):
            self.assertIn(words, found[0]["why"])
        loose = [f for f in checkpoint.findings(build(threads("x", 6, tags=False)), TODAY) if f["kind"] == "unexplained"]
        self.assertTrue(loose[0]["why"].startswith("the 6 pieces with no subject tag have no walkthrough: add one"), loose[0]["why"])
        self.assertTrue(found[0]["why"].startswith("the thread «a» has 6 pieces and no walkthrough: add one"), found[0]["why"])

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

    def test_review_set_does_not_count_a_change_of_the_node_session_which_changes_in_every_update_and_touches_everything(self):
        before = {"nodes": [node("session", summary="old"), node("resumen"), node("api"), node("db")]}
        after = source([node("api"), node("db")], [edge("session", "api"), edge("session", "db")], [item("d", nodes=["session"])])
        self.assertEqual(checkpoint.review_set(after, before, TODAY), [])



if __name__ == "__main__":
    unittest.main()
