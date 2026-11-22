"""Tests for the live map of a Claude Code session: the SessionStart hook finds the map of a session or starts it, and never disturbs."""
import contextlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402
import live  # noqa: E402

SESSION = {"session_id": "0a6b0073-fc98-4745-b9b4-d404fa92e012", "cwd": "/work/monobloco", "transcript_path": "/t.jsonl", "source": "startup"}


class LiveTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home, self.base = Path(self.tmp.name) / "home", Path(self.tmp.name) / "sessions"
        patch = mock.patch.dict(os.environ, {"FLOW_MAP_HOME": str(self.home)})
        patch.start()
        self.addCleanup(patch.stop)
        os.environ.pop(live.GUARD, None)

    def run_hook(self, payload):
        out = io.StringIO()
        with mock.patch("sys.stdin", io.StringIO(payload if isinstance(payload, str) else json.dumps(payload))), contextlib.redirect_stdout(out):
            code = live.hook_start(str(self.base))
        return code, out.getvalue()

    def maps(self):
        return sorted(p.name for p in self.base.glob("*") if (p / "map.json").exists()) if self.base.exists() else []

    def test_a_new_session_gets_a_valid_map_and_a_resumed_one_gets_the_same_map(self):
        self.assertEqual(self.run_hook(SESSION), (0, ""))
        [name] = self.maps()
        self.assertTrue(name.endswith("-0a6b0073"))
        self.assertEqual(flowmap.check(self.base / name), [])
        self.run_hook({**SESSION, "source": "resume"})
        self.assertEqual(self.maps(), [name])

    def test_a_lost_registry_does_not_make_a_second_map_and_a_deleted_map_is_made_again(self):
        self.run_hook(SESSION)
        [name] = self.maps()
        (self.home / "live" / "index.json").unlink()
        self.run_hook(SESSION)
        self.assertEqual(self.maps(), [name])
        entry = json.loads((self.home / "live" / "index.json").read_text())[SESSION["session_id"]]
        self.assertEqual(Path(entry["folder"]).name, name)

    def test_the_hook_of_the_headless_run_and_a_wrong_payload_do_nothing_and_never_fail(self):
        with mock.patch.dict(os.environ, {live.GUARD: "1"}):
            self.assertEqual(self.run_hook(SESSION), (0, ""))
        self.assertEqual(self.maps(), [])
        self.assertEqual(self.run_hook("not json"), (0, ""))
        self.assertEqual(self.run_hook({"cwd": "/x"}), (0, ""))
        self.assertIn("JSONDecodeError", (self.home / "live" / "hook.log").read_text())


if __name__ == "__main__":
    unittest.main()
