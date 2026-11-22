"""Tests for the script that adds the live-map hook to the settings of Claude Code."""
import contextlib
import importlib.util
import io
import json
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent.parent / "tools" / "install-live-hook.py"
spec = importlib.util.spec_from_file_location("install_live_hook", SCRIPT)
install = importlib.util.module_from_spec(spec)
spec.loader.exec_module(install)


class InstallLiveHookTest(unittest.TestCase):
    def run_script(self, *args):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return install.main(list(args))

    def test_it_only_shows_without_apply_then_adds_once_keeps_the_rest_and_keeps_a_copy(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "settings.json"
            other = {"type": "command", "command": "echo other"}
            path.write_text(json.dumps({"model": "x", "hooks": {"SessionStart": [{"hooks": [other]}], "Stop": [{"hooks": [other]}]}}))
            before = path.read_text()
            self.assertEqual(self.run_script("--settings", str(path)), 0)
            self.assertEqual(path.read_text(), before, "without --apply nothing is written")

            self.assertEqual(self.run_script("--settings", str(path), "--apply"), 0)
            self.assertEqual(self.run_script("--settings", str(path), "--apply"), 0)
            settings = json.loads(path.read_text())
            commands = [h["command"] for g in settings["hooks"]["SessionStart"] for h in g["hooks"]]
            self.assertEqual(len(commands), 2)
            self.assertIn("flowmap.py live", commands[1])
            self.assertEqual(settings["model"], "x")
            stop = [h["command"] for g in settings["hooks"]["Stop"] for h in g["hooks"]]
            self.assertEqual((stop[0], len(stop), "live" in stop[1] and stop[1].endswith("--notify")), ("echo other", 2, True))
            for event, flag in (("SessionEnd", "--final"), ("PreCompact", "--final")):
                self.assertTrue(settings["hooks"][event][0]["hooks"][0]["command"].endswith(flag))
            self.assertEqual(len(list(Path(tmp).glob("settings.json.bak-*"))), 1, "one copy: the second run changed nothing")

    def test_a_hook_that_points_at_another_folder_is_pointed_at_the_new_one_not_added_twice(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "settings.json"
            self.run_script("--settings", str(path), "--folder", "/old/sessions", "--apply")
            self.run_script("--settings", str(path), "--folder", "/new/sessions", "--apply")
            commands = [h["command"] for g in json.loads(path.read_text())["hooks"]["SessionStart"] for h in g["hooks"]]
            self.assertEqual(len(commands), 1)
            self.assertIn("live /new/sessions --start", commands[0])
            stops = [h["command"] for g in json.loads(path.read_text())["hooks"]["Stop"] for h in g["hooks"]]
            self.assertEqual((len(stops), "live /new/sessions --notify" in stops[0]), (1, True))

    def test_a_settings_file_that_is_not_json_is_left_alone(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "settings.json"
            path.write_text("{ not json")
            self.assertEqual(self.run_script("--settings", str(path), "--apply"), 1)
            self.assertEqual(path.read_text(), "{ not json")


if __name__ == "__main__":
    unittest.main()
