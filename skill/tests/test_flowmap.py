"""Tests for the flowmap CLI: JSON schema, recapture with change detection."""
import contextlib
import io
import json
import struct
import subprocess
import sys
import tempfile
import unittest
import zlib
from datetime import datetime, timedelta, timezone
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402


def make_png(path, width=40, height=80, shade=0):
    raw = b"".join(b"\x00" + bytes([shade]) * width for _ in range(height))

    def chunk(kind, body):
        crc = zlib.crc32(kind + body) & 0xFFFFFFFF
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", crc)

    header = struct.pack(">IIBBBBB", width, height, 8, 0, 0, 0, 0)
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    )
    return path


class FlowMapTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / "map"
        self.inputs = Path(self.tmp.name) / "in"
        self.inputs.mkdir()
        flowmap.init(self.root, title="Feature X", platform="ios")

    def png(self, name="a.png", **kwargs):
        return make_png(self.inputs / name, **kwargs)

    def tree(self, text, name="t.txt"):
        path = self.inputs / name
        path.write_text(text)
        return path

    def add(self, screen_id, **kwargs):
        defaults = dict(title=screen_id.upper(), flow="Sign in", image=self.png(f"{screen_id}.png"))
        defaults.update(kwargs)
        return flowmap.add(self.root, screen_id, **defaults)

    def data(self):
        return json.loads((self.root / "map.json").read_text())

    def days_ago(self, days):
        return (datetime.now(timezone.utc) - timedelta(days=days)).isoformat(timespec="seconds")

    def cli(self, *args):
        """Runs `flowmap.main` in process; returns (exit code, stdout, stderr)."""
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            try:
                code = flowmap.main([str(a) for a in args])
            except SystemExit as exit:  # argparse refusing an unknown command or option
                code = exit.code
        return code, out.getvalue(), err.getvalue()

    def folder_snapshot(self):
        return {str(p.relative_to(self.root)): p.read_bytes() for p in sorted(self.root.rglob("*")) if p.is_file()}

    # --- init / add -------------------------------------------------------

    def test_init_refuses_to_overwrite_existing_map(self):
        with self.assertRaises(flowmap.FlowMapError):
            flowmap.init(self.root, title="another", platform="web")

    def test_add_first_screen_becomes_entry_and_creates_flow(self):
        self.add("login", title="Login", flow="Sign in")
        data = self.data()
        self.assertEqual(data["entry"], "login")
        self.assertEqual([f["title"] for f in data["flows"]], ["Sign in"])
        screen = data["screens"][0]
        self.assertEqual((screen["width"], screen["height"]), (40, 80))
        self.assertTrue((self.root / screen["image"]).exists())

    def test_add_with_from_creates_edge_and_reuses_flow(self):
        self.add("a")
        self.add("b", from_id="a", action="tap Continue")
        data = self.data()
        self.assertEqual(len(data["flows"]), 1)
        self.assertEqual(data["edges"], [{"from": "a", "to": "b", "action": "tap Continue"}])

    def test_add_rejects_duplicate_id_unknown_parent_and_missing_action(self):
        self.add("a")
        with self.assertRaises(flowmap.FlowMapError):
            self.add("a")
        with self.assertRaises(flowmap.FlowMapError):
            self.add("b", from_id="zzz", action="tap")
        with self.assertRaises(flowmap.FlowMapError):
            self.add("b", from_id="a")

    def test_add_rejects_invalid_id(self):
        with self.assertRaises(flowmap.FlowMapError):
            self.add("With Spaces")

    def test_add_reads_jpeg_dimensions_even_with_a_png_extension(self):
        def segment(marker, body):
            return b"\xff" + bytes([marker]) + struct.pack(">H", len(body) + 2) + body

        sof = struct.pack(">BHHB", 8, 800, 1024, 1) + b"\x01\x11\x00"
        jpeg = b"\xff\xd8" + segment(0xE1, b"Exif\x00\x00" + b"x" * 40) + segment(0xC0, sof) + b"\xff\xd9"
        image = self.inputs / "mac.png"
        image.write_bytes(jpeg)
        self.add("a", image=image)
        screen = self.data()["screens"][0]
        self.assertEqual((screen["width"], screen["height"]), (1024, 800))

    def test_add_keeps_a_given_capture_date_and_screen_meta(self):
        self.add("a", captured_at="2026-10-29T12:23:17+00:00", meta={"sha256": "abc", "controller": "agent-device"})
        screen = self.data()["screens"][0]
        self.assertEqual(screen["capturedAt"], "2026-10-29T12:23:17+00:00")
        self.assertEqual(screen["meta"], {"sha256": "abc", "controller": "agent-device"})

    def test_screens_without_meta_do_not_get_the_key(self):
        self.add("a")
        self.assertNotIn("meta", self.data()["screens"][0])

    def test_init_stores_map_meta(self):
        root = Path(self.tmp.name) / "withmeta"
        flowmap.init(root, title="X", platform="ios", meta={"version": "1.2", "blocks": ["Pro"]})
        self.assertEqual(json.loads((root / "map.json").read_text())["meta"], {"version": "1.2", "blocks": ["Pro"]})

    def test_update_keeps_screen_meta(self):
        self.add("a", meta={"note": "x"}, tree=self.tree("Button A\n"))
        flowmap.update(self.root, "a", self.png("a2.png"), tree=self.tree("Button B\n"))
        self.assertEqual(self.data()["screens"][0]["meta"], {"note": "x"})

    # --- link / frontier --------------------------------------------------

    def test_link_adds_edge_between_existing_screens_and_is_idempotent(self):
        self.add("a")
        self.add("b", from_id="a", action="go")
        flowmap.link(self.root, "b", "a", "back")
        flowmap.link(self.root, "b", "a", "back")
        self.assertEqual(len(self.data()["edges"]), 2)

    def test_frontier_is_resolved_when_the_branch_gets_explored(self):
        self.add("a")
        flowmap.frontier(self.root, "a", "tap Settings")
        self.assertEqual(self.data()["frontier"], [{"from": "a", "action": "tap Settings"}])
        self.add("b", from_id="a", action="tap Settings")
        self.assertEqual(self.data()["frontier"], [])

    def test_frontier_is_resolved_by_link(self):
        self.add("a")
        self.add("b")
        flowmap.frontier(self.root, "a", "tap B")
        flowmap.link(self.root, "a", "b", "tap B")
        self.assertEqual(self.data()["frontier"], [])

    # --- update -----------------------------------------------------------

    def test_update_with_digits_only_change_is_not_a_change(self):
        self.add("a", tree=self.tree("Button Continue\nText 12 items\n"))
        result = flowmap.update(self.root, "a", self.png("a2.png", shade=9), tree=self.tree("Button Continue\nText 47 items\n"))
        self.assertFalse(result["changed"])
        self.assertEqual(self.data()["screens"][0]["status"], "ok")

    def test_update_with_text_change_marks_changed_and_records_diff(self):
        self.add("a", tree=self.tree("Button Continue\nText Welcome\n"))
        result = flowmap.update(self.root, "a", self.png("a2.png"), tree=self.tree("Button Next\nText Welcome\n"))
        self.assertTrue(result["changed"])
        screen = self.data()["screens"][0]
        self.assertEqual(screen["status"], "changed")
        self.assertEqual(screen["lastChange"]["added"], ["button next"])
        self.assertEqual(screen["lastChange"]["removed"], ["button continue"])
        self.assertLess(screen["lastChange"]["similarity"], 1)

    def test_diff_collapses_coordinate_noise(self):
        self.add("a", tree=self.tree('Button "Go" (0.1, 0.2, 0.3, 0.4)\n'))
        flowmap.update(self.root, "a", self.png("a2.png"), tree=self.tree('Button "Stop" (0.1, 0.2, 0.3, 0.4)\n'))
        change = self.data()["screens"][0]["lastChange"]
        self.assertEqual(change["added"], ['button "stop" (#)'])
        self.assertEqual(change["removed"], ['button "go" (#)'])

    def test_update_without_tree_drops_the_stale_stored_tree(self):
        self.add("a", tree=self.tree("Button A\n"))
        flowmap.update(self.root, "a", self.png("a2.png", shade=5))
        self.assertFalse((self.root / "trees" / "a.txt").exists())
        self.assertEqual(self.data()["screens"][0]["fingerprintKind"], "image")

    def test_update_without_trees_falls_back_to_image_hash(self):
        self.add("a", image=self.png("a1.png", shade=1))
        same = flowmap.update(self.root, "a", self.png("same.png", shade=1))
        self.assertFalse(same["changed"])
        different = flowmap.update(self.root, "a", self.png("diff.png", shade=200))
        self.assertTrue(different["changed"])

    def test_update_replaces_the_stored_image(self):
        self.add("a", image=self.png("a1.png", width=40, height=80))
        flowmap.update(self.root, "a", self.png("a2.png", width=60, height=90))
        screen = self.data()["screens"][0]
        self.assertEqual((screen["width"], screen["height"]), (60, 90))

    def test_update_accepts_the_image_already_stored_in_the_map(self):
        self.add("a")
        stored = self.root / self.data()["screens"][0]["image"]
        result = flowmap.update(self.root, "a", stored)
        self.assertFalse(result["changed"])
        self.assertTrue(stored.exists())

    def test_update_unknown_screen_fails(self):
        with self.assertRaises(flowmap.FlowMapError):
            flowmap.update(self.root, "zzz", self.png())

    def test_reuse_says_same_with_the_age_when_the_tree_matches_and_refuses_without_raising_or_writing(self):
        self.add("a", tree=self.tree("Button Continue\nText 12 items\n"), captured_at=self.days_ago(10))
        self.add("shot", image=self.png("shot.png", shade=3), captured_at=self.days_ago(10))  # no tree: its fingerprint is an image hash
        # (case, id, tree text or None for a file that does not exist, exit code, words in stdout, words in stderr)
        cases = [
            ("same tree up to digits", "a", "Button Continue\nText 47 items\n", 0, ["same", "10"], []),
            ("different tree", "a", "Button Next\nText Welcome\n", 1, ["changed"], []),
            ("unknown screen", "zzz", "Button Continue\n", 1, [], ["zzz"]),
            ("missing tree file", "a", None, 1, [], ["missing.txt"]),
            ("stored fingerprint from an image", "shot", "Button Continue\n", 1, [], ["image"]),
            ("empty tree file", "a", "  \n\n", 1, [], ["empty"]),
        ]
        for name, screen_id, text, expected_code, in_stdout, in_stderr in cases:
            with self.subTest(name):
                tree = self.tree(text, "new.txt") if text is not None else self.inputs / "missing.txt"
                before = self.folder_snapshot()
                code, out, err = self.cli("reuse", self.root, "--id", screen_id, "--tree", tree)
                self.assertEqual(code, expected_code, (out, err))
                for word in in_stdout:
                    self.assertIn(word, out)
                for word in in_stderr:
                    self.assertIn(word, err)
                if expected_code == 1 and not in_stdout:  # a refusal is not an answer
                    self.assertNotIn("same", out)
                    self.assertNotIn("changed", out)
                self.assertEqual(self.folder_snapshot(), before)

    def test_status_older_lists_screens_captured_more_than_that_many_days_ago_and_none_without_it(self):
        self.add("old", captured_at=self.days_ago(10))
        self.add("fresh", captured_at=self.days_ago(2))
        code, out, _ = self.cli("status", self.root)
        self.assertEqual((code, out), (0, "no changes or pending branches\n"))
        code, out, _ = self.cli("status", self.root, "--older", 5)
        self.assertEqual(code, 0)
        lines = out.splitlines()
        self.assertTrue(any("old" in line.split() and "10" in line for line in lines), out)
        self.assertFalse(any("fresh" in line.split() for line in lines), out)

    def test_ack_clears_changed_status(self):
        self.add("a", tree=self.tree("Button A\n"))
        flowmap.update(self.root, "a", self.png("a2.png"), tree=self.tree("Button B\n"))
        flowmap.ack(self.root, "a")
        screen = self.data()["screens"][0]
        self.assertEqual(screen["status"], "ok")
        self.assertNotIn("lastChange", screen)

    # --- check / build ----------------------------------------------------

    def test_check_reports_dangling_edges_and_missing_images(self):
        self.add("a")
        data = self.data()
        data["edges"].append({"from": "a", "to": "ghost", "action": "x"})
        (self.root / data["screens"][0]["image"]).unlink()
        flowmap._save(self.root, data)
        problems = flowmap.check(self.root)
        self.assertTrue(any("ghost" in p for p in problems))
        self.assertTrue(any("image" in p for p in problems))

    def test_check_passes_on_a_healthy_map(self):
        self.add("a")
        self.add("b", from_id="a", action="go")
        self.assertEqual(flowmap.check(self.root), [])

    def test_check_reports_a_screen_without_flow_or_a_map_without_frontier_as_problems_and_exits_1(self):
        self.add("a")
        healthy = self.data()
        for key, named in (("flow", ("'a'", "flow")), ("frontier", ("frontier",))):
            with self.subTest(key):
                data = json.loads(json.dumps(healthy))
                (data["screens"][0] if key == "flow" else data).pop(key)
                flowmap._save(self.root, data)
                out = io.StringIO()
                with contextlib.redirect_stdout(out):
                    code = flowmap.main(["check", str(self.root)])
                self.assertEqual(code, 1)
                self.assertTrue(any(all(word in line for word in named) for line in out.getvalue().splitlines()), out.getvalue())

    def test_journey_saves_a_walkthrough_over_existing_edges_replaces_it_by_id_and_refuses_what_the_map_does_not_have(self):
        for screen_id, from_id in (("a", None), ("b", "a"), ("c", "b"), ("d", None)):
            self.add(screen_id, **({"from_id": from_id, "action": f"go {screen_id}"} if from_id else {}))
        self.cli("link", self.root, "--from", "c", "--to", "a", "--action", "back")
        self.cli("link", self.root, "--from", "d", "--to", "d", "--action", "refresh")
        flowmap._save(self.root, {**self.data(), "meta": {"subtitle": "iPhone"}})

        def journey(journey_id, title, *steps):
            return self.cli("journey", self.root, "--id", journey_id, "--title", title, *[part for screen, text in steps for part in ("--step", screen, text)])

        code, _, err = journey("tour", "Tour", ("a", "Start"), ("b", "Second"), ("c", "Third"), ("a", "Back"))
        self.assertEqual((code, err), (0, ""))
        tour = {"id": "tour", "title": "Tour", "steps": [
            {"piece": "a", "title": "Start"}, {"piece": "b", "from": "a", "title": "Second"}, {"piece": "c", "from": "b", "title": "Third"}, {"piece": "a", "from": "c", "title": "Back"}]}
        self.assertEqual(self.data()["meta"], {"subtitle": "iPhone", "walkthroughs": [tour]})

        self.assertEqual(journey("tour", "Short", ("a", "Only"))[0], 0)  # the same id replaces it, and one step is a journey
        short = {"id": "tour", "title": "Short", "steps": [{"piece": "a", "title": "Only"}]}
        self.assertEqual(self.data()["meta"]["walkthroughs"], [short])
        self.assertEqual(journey("loop", "Loop", ("d", "Here"), ("d", "Again"))[0], 0)  # a repeated screen follows its own edge
        self.assertEqual([w["id"] for w in self.data()["meta"]["walkthroughs"]], ["tour", "loop"])

        before = self.data()["meta"]
        self.add("e", from_id="c", action="go e")
        self.cli("link", self.root, "--from", "e", "--to", "a", "--action", "back")
        self.cli("update", self.root, "--id", "a", "--image", self.png("a2.png", shade=90))
        self.assertEqual(self.data()["meta"], before)
        self.assertEqual(self.cli("check", self.root), (0, "ok\n", ""))

        pieces_root = Path(self.tmp.name) / "pieces"
        flowmap.init(pieces_root, title="Pieces", platform="web")
        flowmap.add(pieces_root, "api", title="api", flow="Core", image=self.png("api.png"), meta={"kind": "piece", "type": "service"})
        snapshot = lambda root: {str(p.relative_to(root)): p.read_bytes() for p in sorted(Path(root).rglob("*")) if p.is_file()}
        refusals = (
            ("a screen the map does not have", self.root, [("a", "x"), ("ghost", "y")], ("ghost", "step 2")),
            ("a step with no edge from the screen before it", self.root, [("a", "x"), ("c", "y")], ("a", "c", "step 2")),
            ("an edge that runs the other way", self.root, [("b", "x"), ("a", "y")], ("b", "a", "step 2")),
            ("a repeated screen with no edge to itself", self.root, [("a", "x"), ("a", "y")], ("a", "step 2")),
            ("a map whose screens are pieces", pieces_root, [("api", "x")], ("pieces",)),
        )
        for name, root, steps, words in refusals:
            with self.subTest(name):
                saved = snapshot(root)
                code, _, err = self.cli("journey", root, "--id", "bad", "--title", "Bad", *[part for screen, text in steps for part in ("--step", screen, text)])
                self.assertEqual(code, 1)
                for word in words:
                    self.assertIn(word, err)
                self.assertEqual(snapshot(root), saved)

    def test_cli_roundtrip(self):
        cli = [sys.executable, str(SCRIPTS / "flowmap.py")]
        root = Path(self.tmp.name) / "cli"
        image = self.png("cli.png")
        run = lambda *args: subprocess.run([*cli, *args], capture_output=True, text=True)
        self.assertEqual(run("init", str(root), "--title", "CLI", "--platform", "web").returncode, 0)
        self.assertEqual(run("add", str(root), "--id", "home", "--title", "Home", "--flow", "Main", "--image", str(image)).returncode, 0)
        bad = run("add", str(root), "--id", "home", "--title", "x", "--flow", "Main", "--image", str(image))
        self.assertEqual(bad.returncode, 1)
        self.assertIn("home", bad.stderr)

    def test_sibling_prints_the_first_free_folder_and_creates_nothing(self):
        cli = [sys.executable, str(SCRIPTS / "flowmap.py")]
        base = Path(self.tmp.name) / "siblings"
        base.mkdir()
        listing = lambda: sorted(str(p.relative_to(base)) for p in base.rglob("*"))

        def sibling(folder):
            before = listing()
            result = subprocess.run([*cli, "sibling", str(folder)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(listing(), before)
            return result.stdout.strip()

        self.assertEqual(sibling(base / "m"), str(base / "m-2"))  # the folder does not exist
        flowmap.init(base / "m", title="M", platform="web")
        self.assertEqual(sibling(base / "m"), str(base / "m-2"))  # the folder holds a map
        self.assertEqual(sibling(f"{base / 'm'}/"), str(base / "m-2"))  # trailing slash
        flowmap.init(base / "m-2", title="M2", platform="web")
        self.assertEqual(sibling(base / "m"), str(base / "m-3"))  # -2 holds a map
        (base / "m-3").write_text("not a folder")
        self.assertEqual(sibling(base / "m"), str(base / "m-4"))  # -3 is a file
        (base / "m-4").mkdir()
        self.assertEqual(sibling(base / "m"), str(base / "m-4"))  # an empty folder is free


if __name__ == "__main__":
    unittest.main()
