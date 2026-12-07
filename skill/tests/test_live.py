"""Tests for the live map of a Claude Code session: the SessionStart hook finds the map of a session or starts it, and never disturbs."""
import contextlib
import datetime
import io
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402
import live  # noqa: E402

SESSION = {"session_id": "0a6b0073-fc98-4745-b9b4-d404fa92e012", "cwd": "/work/monobloco", "transcript_path": "/t.jsonl", "source": "startup"}


class HookCase(unittest.TestCase):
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



class LiveTest(HookCase):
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

    def test_the_load_of_the_machine_is_busy_above_a_number_of_runs_for_each_core(self):
        for load, cores, busy in ((40, 10, True), (15, 10, False), (5, 2, True), (0.5, 8, False)):
            with self.subTest(load=load, cores=cores), mock.patch("os.getloadavg", return_value=(load, load, load)), mock.patch("os.cpu_count", return_value=cores):
                reason = live.machine_pressure()
                self.assertEqual(bool(reason), busy)
                if busy: self.assertIn(str(cores), reason)



class PromptTest(unittest.TestCase):
    def test_the_update_prompt_asks_for_four_sections_on_the_session_node_in_order(self):
        prompt = live._prompt("/tmp/map")
        rule = next((line for line in prompt.splitlines() if "sections" in line), "")
        self.assertTrue(rule, "no line of the prompt speaks of sections")
        positions = [rule.lower().index(word) for word in ("asked", "done", "decided", "open")]
        self.assertEqual(positions, sorted(positions))
        self.assertIn("`session`", rule)
        self.assertIn("one sentence", rule)

    def test_the_update_prompt_allows_one_walkthrough_for_each_thread_and_states_the_same_caps_as_the_code(self):
        rule = next((line for line in live._prompt("/tmp/map").splitlines() if "walkthroughs" in line), "")
        self.assertTrue(rule, "no line of the prompt speaks of walkthroughs")
        self.assertNotIn("Do not add", rule)
        self.assertIn("thread", rule)
        self.assertRegex(rule, rf"at most {live.MAX_WALKTHROUGHS}\b")
        self.assertIn(f"at most {live.MAX_STEPS_PER_WALKTHROUGH} steps", rule)


class DrainTest(HookCase):
    def setUp(self):
        super().setUp()
        self.transcript = Path(self.tmp.name) / "session.jsonl"
        self.session = {**SESSION, "transcript_path": str(self.transcript)}
        self.run_hook(self.session)
        [self.map] = [p for p in self.base.glob("*") if (p / "map.json").exists()]
        calm = mock.patch.object(live, "machine_pressure", return_value=None)  # what the machine is doing while the tests run must not decide them
        calm.start()
        self.addCleanup(calm.stop)

    def say(self, *lines):
        with open(self.transcript, "a", encoding="utf-8") as f:
            for line in lines: f.write(json.dumps(line) + "\n")

    def notice(self, final=False, spawn=None):
        spawned = []
        with mock.patch("sys.stdin", io.StringIO(json.dumps(self.session))), contextlib.redirect_stdout(io.StringIO()):
            live.hook_notify(str(self.base), final=final, spawn=spawn or spawned.append)
        return spawned

    def registry(self):
        return json.loads((self.home / "live" / "index.json").read_text())[SESSION["session_id"]]

    def source(self):
        return json.loads((self.map / "pieces.json").read_text())

    def edit(self, change):
        def runner(prompt, folder):
            runner.prompts.append(prompt)
            source = self.source()
            change(source)
            (self.map / "pieces.json").write_text(json.dumps(source))
            return True
        runner.prompts = []
        return runner

    def read_delta(self, seen):
        """A runner that leaves the new conversation text it was given in `seen`, and changes nothing."""
        def runner(prompt, folder):
            seen.append((self.map / "live-delta.md").read_text())
            return True
        return runner

    def runs_log(self):
        path = self.home / "live" / "runs.jsonl"
        return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []

    def quiet(self):
        """A moment when the session has been quiet long enough for a non-final notice to be due."""
        return time.time() + live.IDLE_SECONDS + 1

    @contextlib.contextmanager
    def frozen_today(self, day):
        """`datetime.date.today()` answers `day` (a YYYY-MM-DD text). The builder reads the same module, so its check of future dates agrees."""
        fixed = datetime.date.fromisoformat(day)

        class Frozen(datetime.date):
            today = classmethod(lambda cls: fixed)
        with mock.patch.object(datetime, "date", Frozen): yield

    def test_the_title_of_the_map_is_the_name_the_person_gave_the_session_and_its_topic_and_needs_no_run(self):
        self.say({"type": "custom-title", "customTitle": "sagrado"}, {"type": "ai-title", "aiTitle": "Sagrado Corazón ER patients integration"})
        self.notice()
        title = "sagrado · Sagrado Corazón ER patients integration"
        self.assertEqual(self.registry()["title"], title)
        self.assertEqual(self.source()["title"], title)
        self.assertEqual(json.loads((self.map / "map.json").read_text())["title"], title)
        self.say({"type": "ai-title", "aiTitle": "Sagrado: urgencias en el censo"})  # the topic moves on, the name stays
        self.notice()
        self.assertEqual(self.registry()["title"], "sagrado · Sagrado: urgencias en el censo")
        self.assertEqual(flowmap.check(self.map), [])

    def test_the_topic_the_run_wrote_wins_over_the_ai_title_and_a_fork_marker_is_cut(self):
        self.say({"type": "custom-title", "customTitle": "QUERY"}, {"type": "ai-title", "aiTitle": "QUERY ⑂ Necesito hacer un documento interactivo"})
        self.notice()
        self.assertEqual(self.registry()["title"], "QUERY", "the name already says it: the cut ai-title repeats it")
        runner = self.edit(lambda source: source.update(title="Asistente de Cerebro: dinero por estancia"))
        self.say({"role": "user", "type": "user", "message": {"content": "una pregunta"}})
        self.notice(final=True)
        live.drain_once(runner)
        self.assertEqual(self.registry()["title"], "QUERY · Asistente de Cerebro: dinero por estancia")
        self.say({"type": "ai-title", "aiTitle": "Otro tema"})
        self.notice()
        self.assertEqual(self.registry()["title"], "QUERY · Asistente de Cerebro: dinero por estancia")

    def test_an_update_that_leaves_the_composed_title_in_the_map_keeps_the_topic_alone_and_the_name_once(self):
        self.say({"type": "custom-title", "customTitle": "fflags"}, {"type": "ai-title", "aiTitle": "Resolver de flags"})
        self.notice()
        self.assertEqual(self.source()["title"], "fflags · Resolver de flags")  # the refresh puts the composed title in the map
        self.say({"role": "user", "type": "user", "message": {"content": "una pregunta"}})
        self.notice(final=True)
        decision = {"id": "db", "title": "Use Postgres", "why": "Said so", "nodes": ["session"], "evidence": "deduced"}
        live.drain_once(self.edit(lambda source: source.update(decisions=[decision])))  # the run does not touch `title`
        entry = self.registry()
        self.assertEqual((entry["generated"], entry["title"]), ("Resolver de flags", "fflags · Resolver de flags"))

    def test_a_stored_topic_that_already_carries_the_name_shows_the_name_once_on_the_next_title_refresh(self):
        live._save_entry(SESSION["session_id"], {"generated": "FFlags · fflags · Resolver de flags"})
        self.say({"type": "custom-title", "customTitle": "fflags"})
        self.notice()
        title = "fflags · Resolver de flags"
        self.assertEqual(self.registry()["title"], title)
        self.assertEqual(self.source()["title"], title)
        self.assertEqual(json.loads((self.map / "map.json").read_text())["title"], title)

    def test_a_notice_repairs_the_title_in_all_three_files_when_only_one_or_two_of_them_differ(self):
        self.say({"type": "custom-title", "customTitle": "fflags"}, {"type": "ai-title", "aiTitle": "Resolver de flags"})
        self.notice()
        title = "fflags · Resolver de flags"
        self.assertEqual(self.registry()["title"], title)  # the registry is right in every case below
        for name, in_pieces, in_map in (
            ("the map.json title is stale and has no name", title, "Old topic"),
            ("pieces.json holds only the topic", "Resolver de flags", title),
            ("registry right, pieces.json and map.json stale", "Old topic", "Older topic"),
        ):
            with self.subTest(name):
                (self.map / "pieces.json").write_text(json.dumps({**self.source(), "title": in_pieces}))
                flowmap._save(self.map, {**flowmap._load(self.map), "title": in_map})
                self.notice()
                self.assertEqual(
                    (self.registry()["title"], self.source()["title"], json.loads((self.map / "map.json").read_text())["title"]), (title, title, title))

    def test_a_notice_is_left_for_each_turn_and_the_drainer_starts_only_when_none_runs(self):
        self.assertEqual(len(self.notice()), 1)
        with open(self.home / "live" / "drain.lock", "a") as lock:  # a drainer is running
            live.fcntl.flock(lock, live.fcntl.LOCK_EX)
            self.assertEqual(self.notice(), [])
        queue = json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())
        self.assertEqual((queue["seq"], queue["final"], queue["transcript"]), (2, False, str(self.transcript)))
        self.notice(final=True)
        self.assertTrue(json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())["final"])

    def test_condense_keeps_only_what_was_said_and_resumes_where_it_stopped(self):
        self.say({"type": "user", "message": {"content": "Use Postgres <system-reminder>noise</system-reminder>"}},
                 {"type": "user", "isMeta": True, "message": {"content": "meta"}},
                 {"type": "user", "message": {"content": [{"type": "tool_result", "content": "PATIENT DATA"}]}},
                 {"type": "assistant", "message": {"content": [{"type": "thinking", "thinking": "hmm"}, {"type": "text", "text": "Done"}, {"type": "tool_use", "name": "Bash"}]}},
                 {"type": "user", "isSidechain": True, "message": {"content": "subagent"}})
        with open(self.transcript, "a") as f: f.write('{"type": "user", "message": {"con')  # still being written
        text, offset, _ = live.condense(str(self.transcript), 0)
        self.assertEqual(text, "PERSON: Use Postgres\n\nASSISTANT: Done")
        self.assertNotIn("PATIENT", text)
        self.assertEqual(live.condense(str(self.transcript), offset)[:2], ("", offset))
        with open(self.transcript, "a") as f: f.write('tent": "later"}}\n')  # the line is finished
        self.say({"type": "assistant", "message": {"content": "More"}})
        self.assertEqual(live.condense(str(self.transcript), offset)[0], "PERSON: later\n\nASSISTANT: More")

    def test_an_update_edits_the_map_keeps_what_was_pinned_and_marks_the_session_done(self):
        source = self.source()
        source["decisions"] = [{"id": "keep", "title": "Mine", "why": "I said so", "nodes": ["session"], "evidence": "deduced", "pinned": True}]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Let us use Postgres"}})
        self.notice(final=True)

        def change(src):
            src["title"] = "Postgres choice"
            src["decisions"] = [{"id": "keep", "title": "Changed", "why": "x", "nodes": ["session"], "evidence": "deduced"},
                                {"id": "db", "title": "Use Postgres", "why": "Said so", "nodes": ["session"], "evidence": "deduced"}]
        runner = self.edit(change)
        self.assertEqual(live.drain_once(runner), (1, False))
        decisions = {d["id"]: d for d in json.loads((self.map / "map.json").read_text())["meta"]["decisions"]}
        self.assertEqual((decisions["keep"]["title"], decisions["db"]["title"]), ("Mine", "Use Postgres"))
        entry = self.registry()
        self.assertEqual((entry["done_seq"], entry["title"], entry["offset"] > 0), (1, "Postgres choice", True))
        self.assertFalse((self.map / "live-delta.md").exists())
        self.assertIn("pinned", runner.prompts[0])
        self.assertEqual(live.drain_once(runner), (0, False), "nothing new: nothing to do")

    def test_an_update_writes_the_task_list_of_the_session_on_its_node_and_tells_the_run(self):
        self.say({"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "a", "name": "TaskCreate", "input": {"subject": "Fix login"}}]}},
                 {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": "a", "content": "Task #1 created successfully: Fix login"}]}},
                 {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": "b", "name": "TaskUpdate", "input": {"taskId": "1", "status": "completed"}}]}},
                 {"type": "user", "message": {"content": "Login is fixed, thanks"}})
        self.notice(final=True)

        def change(src):  # the run may not touch the section that the code keeps
            session = next(n for n in src["nodes"] if n["id"] == "session")
            session["sections"] = [{"title": "Pedido", "items": ["Arreglar el login"]}, {"title": "Tareas (0 de 9 hechas)", "items": ["made up"]}]
        runner = self.edit(change)
        self.assertEqual(live.drain_once(runner), (1, False))
        self.assertIn("- done: Fix login", runner.prompts[0])
        session = next(n for n in self.source()["nodes"] if n["id"] == "session")
        self.assertEqual(session["sections"], [{"title": "Pedido", "items": ["Arreglar el login"]}, {"title": "Tareas (1 de 1 hechas)", "items": ["✓ Fix login"]}])
        self.assertIn("<li>✓ Fix login</li>", (self.map / "screens-src" / "session.html").read_text())

    def grown_map(self):
        """A map whose section «Abierto» is over its limits (made as an older version left them), with nothing new said since."""
        self.say({"type": "user", "message": {"content": "Let us use Postgres"}})
        self.notice(final=True)
        self.assertEqual(live.drain_once(self.edit(lambda src: None)), (1, False))
        source = self.source()
        session = next(n for n in source["nodes"] if n["id"] == "session")
        session["sections"] = [{"title": "Pedido", "items": ["short"]}, {"title": "Abierto", "items": [f"item {i}" for i in range(6)] + ["x" * 300]}]
        (self.map / "pieces.json").write_text(json.dumps(source))

    def sections(self):
        return {s["title"]: s["items"] for s in next(n for n in self.source()["nodes"] if n["id"] == "session")["sections"]}

    def ask_for_update(self):
        live.request_update(str(self.base), SESSION["session_id"], spawn=lambda base: None)

    def test_an_update_the_person_asks_for_runs_with_nothing_new_said_and_a_session_end_does_not(self):
        self.grown_map()
        self.notice(final=True)  # the session ends and nothing new was said
        runner = self.edit(lambda src: None)
        self.assertEqual(live.drain_once(runner), (1, False))
        self.assertEqual(runner.prompts, [], "a session end with nothing new pays for no run")
        self.ask_for_update()
        seen = {}

        def tidy(src):
            seen.update(delta=(self.map / "live-delta.md").read_text(), sections=self.sections())
            next(n for n in src["nodes"] if n["id"] == "session")["sections"][1]["items"] = ["Falta desplegar", "Falta medir"]
        runner = self.edit(tidy)
        self.assertEqual(live.drain_once(runner), (1, False))
        self.assertEqual(seen["sections"], {"Pedido": ["short"], "Abierto": []}, "the run finds the section over its limits empty")
        self.assertIn("Nothing new", seen["delta"])
        self.assertIn("Old items of «Abierto»", seen["delta"])
        self.assertIn("- item 5\n- " + "x" * 300, seen["delta"])
        self.assertIn("«Abierto» (it had 7 items)", runner.prompts[0])
        self.assertEqual(self.sections(), {"Pedido": ["short"], "Abierto": ["Falta desplegar", "Falta medir"]})
        archived = json.loads((self.map / "pieces.archive.json").read_text())["sections"]
        self.assertEqual([(s["title"], len(s["items"])) for s in archived], [("Abierto", 7)], "the old items are kept")
        self.assertEqual(live.drain_once(runner), (0, False), "the request is served once")

    def test_a_tidy_up_that_leaves_a_section_empty_or_over_five_items_is_told_once_and_then_the_map_goes_back_as_it_was(self):
        self.grown_map()
        before = self.sections()
        self.ask_for_update()
        lazy = self.edit(lambda src: None)
        live.drain_once(lazy)
        self.assertEqual(len(lazy.prompts), 2)
        self.assertIn("section «Abierto» of the node `session` is empty", lazy.prompts[1])
        self.assertEqual(self.sections(), before, "nothing is lost when the run does not write the section again")
        self.ask_for_update()
        wordy = self.edit(lambda src: next(n for n in src["nodes"] if n["id"] == "session")["sections"][1].update(items=[f"i{i}" for i in range(6)]))
        live.drain_once(wordy, now=time.time() + 3600)  # past the wait that follows a failed update
        self.assertIn("section «Abierto» of the node `session` has 6 items, the limit is 5", wordy.prompts[1])
        self.assertEqual(self.sections(), before)

    def test_an_item_a_little_over_the_limit_is_cut_by_the_program_at_a_word_and_costs_no_second_run(self):
        self.say({"type": "user", "message": {"content": "Let us use Postgres"}})
        self.notice(final=True)
        sentence = " ".join(["decidido"] * 25) + " y" * 10  # 25 * 9 + 20 = 245 characters, with spaces to cut at
        self.assertGreater(len(sentence), live.checkpoint.TEXT_MAX)
        runner = self.edit(lambda src: next(n for n in src["nodes"] if n["id"] == "session").update(sections=[{"title": "Abierto", "items": ["short", sentence]}]))
        self.assertEqual(live.drain_once(runner, now=time.time() + 3600), (1, False))
        self.assertEqual(len(runner.prompts), 1, "no second run to cut a few words")
        short, cut = self.sections()["Abierto"]
        self.assertEqual(short, "short", "an item inside the limit is not touched")
        self.assertLessEqual(len(cut), live.checkpoint.TEXT_MAX)
        self.assertTrue(cut.endswith("…") and sentence.startswith(cut[:-1].rstrip()), "it is the start of the same sentence, cut at a word")
        self.assertFalse(cut[:-1].endswith("deci"), "not in the middle of a word")

    def test_a_run_that_writes_a_section_over_the_limits_is_told_once_and_then_the_map_goes_back_as_it_was(self):
        self.say({"type": "user", "message": {"content": "Let us use Postgres"}})
        self.notice(final=True)
        before = (self.map / "pieces.json").read_text()
        for turn, (name, items, problem) in enumerate((("six items", [f"item {i}" for i in range(6)], "has 6 items, the limit is 5"),
                                                       ("a long item", ["x" * 300], "has an item of 300 characters, the limit is 200"))):
            with self.subTest(name):
                runner = self.edit(lambda src: next(n for n in src["nodes"] if n["id"] == "session").update(sections=[{"title": "Abierto", "items": items}]))
                live.drain_once(runner, now=time.time() + 3600 * (turn + 1))  # past the wait that follows a failed update
                self.assertEqual(len(runner.prompts), 2)
                self.assertIn(f"section «Abierto» of the node `session` {problem}", runner.prompts[1])
                self.assertEqual((self.map / "pieces.json").read_text(), before)

    def test_a_section_over_the_limits_that_the_run_leaves_alone_does_not_stop_an_update_that_changes_something_else(self):
        self.grown_map()
        self.say({"type": "user", "message": {"content": "Hello " + "x" * live.MIN_DELTA_CHARS}})
        self.notice(final=True)
        runner = self.edit(lambda src: src.update(title="Another title"))
        self.assertEqual(live.drain_once(runner), (1, False))
        self.assertEqual(len(runner.prompts), 1)
        self.assertEqual(self.source()["title"], "Another title")
        self.assertEqual(len(self.sections()["Abierto"]), 7, "only a tidy-up puts an old section in order")

    def test_a_session_that_is_still_busy_waits_and_an_edit_the_builder_refuses_leaves_the_map_as_it_was(self):
        self.say({"type": "user", "message": {"content": "Hello " + "x" * live.MIN_DELTA_CHARS}})
        self.notice()
        runner = self.edit(lambda src: None)
        self.assertEqual(live.drain_once(runner), (0, True))
        self.assertEqual(runner.prompts, [])

        before = (self.map / "pieces.json").read_text()
        broken = self.edit(lambda src: src["edges"].append({"from": "session", "to": "nowhere"}))
        self.assertEqual(live.drain_once(broken, now=time.time() + live.IDLE_SECONDS + 1), (1, True), "a retry is waiting: the drainer stays")
        self.assertEqual(len(broken.prompts), 2)
        self.assertIn("nowhere", broken.prompts[1], "the second run is told what was wrong")
        self.assertEqual((self.map / "pieces.json").read_text(), before)
        entry = self.registry()
        self.assertEqual((entry["failures"], entry.get("done_seq", 0)), (1, 0))

    def test_a_refused_edit_is_a_failure_even_when_claude_exits_with_zero(self):
        refused = json.dumps({"result": "I could not", "permission_denials": [{"tool_name": "Edit", "tool_input": {"file_path": "/m/pieces.json"}}]})
        self.assertEqual(live._refused(refused), "Edit /m/pieces.json")
        self.assertEqual(live._refused(json.dumps({"result": "ok", "permission_denials": []})), "")
        self.assertEqual(live._refused("not json"), "")

    def test_the_headless_run_is_offered_only_the_tools_read_and_edit_and_may_use_them_only_in_the_map_folder(self):
        done = mock.Mock(returncode=0, stdout=json.dumps({"result": "ok", "total_cost_usd": 0.1}), stderr="")
        with mock.patch("subprocess.run", return_value=done) as run:
            live.run_claude("update the map", str(self.map))
        argv = run.call_args.args[0]
        self.assertIn("--tools", argv)
        self.assertEqual(argv[argv.index("--tools") + 1], "Read,Edit")
        self.assertIn("--strict-mcp-config", argv)
        allowed = argv[argv.index("--allowedTools") + 1:][:2]
        self.assertEqual(allowed, [f"Read(/{self.map}/**)", f"Edit(/{self.map}/**)"])

    def test_the_headless_run_is_not_saved_as_a_session_transcript_unless_flow_map_debug_is_set(self):
        done = mock.Mock(returncode=0, stdout=json.dumps({"result": "ok", "total_cost_usd": 0.1}), stderr="")
        with mock.patch.dict(os.environ), mock.patch("subprocess.run", return_value=done) as run:
            os.environ.pop("FLOW_MAP_DEBUG", None)
            live.run_claude("update the map", str(self.map))
        self.assertIn("--no-session-persistence", run.call_args.args[0])

    def test_the_headless_run_keeps_its_session_transcript_when_flow_map_debug_is_set(self):
        done = mock.Mock(returncode=0, stdout=json.dumps({"result": "ok", "total_cost_usd": 0.1}), stderr="")
        with mock.patch.dict(os.environ, {"FLOW_MAP_DEBUG": "1"}), mock.patch("subprocess.run", return_value=done) as run:
            live.run_claude("update the map", str(self.map))
        self.assertNotIn("--no-session-persistence", run.call_args.args[0])

    def test_the_headless_run_drops_the_anthropic_credentials_only_when_a_local_login_exists_and_no_external_route_is_enabled(self):
        keys = {"ANTHROPIC_API_KEY": "k", "ANTHROPIC_AUTH_TOKEN": "t", "CLAUDE_CODE_OAUTH_TOKEN": "o"}
        login = mock.Mock(returncode=0, stdout=json.dumps({"loggedIn": True, "authMethod": "claude.ai"}), stderr="")
        no_login = mock.Mock(returncode=1, stdout=json.dumps({"loggedIn": False}), stderr="")
        not_json = mock.Mock(returncode=0, stdout="not json", stderr="")
        for name, status, route, dropped in (
            ("a login and no route", login, {}, True),
            ("a login and a gateway", login, {"ANTHROPIC_BASE_URL": "https://gateway.example"}, False),
            ("a login and a route that is switched off", login, {"CLAUDE_CODE_USE_BEDROCK": "0"}, True),
            ("no login", no_login, {}, False),
            ("a login that cannot be read", not_json, {}, False),
        ):
            with self.subTest(name):
                calls = []
                def fake(argv, **kwargs):
                    calls.append((argv, kwargs["env"]))
                    return status if argv[1:3] == ["auth", "status"] else mock.Mock(returncode=0, stdout=json.dumps({"result": "ok"}), stderr="")
                with mock.patch.dict(os.environ, {**keys, **route, "FLOW_MAP_LIVE_CLAUDE": "/bin/claude-fake", "EXTRA": "kept"}), mock.patch("subprocess.run", side_effect=fake):
                    live.run_claude("update the map", str(self.map))
                env = calls[-1][1]
                self.assertEqual(calls[-1][0][1], "-p")
                self.assertEqual([k for k in keys if k in env], [] if dropped else list(keys))
                self.assertEqual(env["EXTRA"], "kept")
                for argv, asked_env in calls[:-1]:
                    self.assertEqual([k for k in keys if k in asked_env], [], "the check of the login must not see the keys: it would report them and not the login")

    def test_a_run_that_exits_with_an_error_logs_why_from_stderr_or_from_the_json_on_stdout_and_never_the_prompt(self):
        error = json.dumps({"type": "result", "subtype": "error_during_execution", "is_error": True, "result": "Credit balance is too low", "total_cost_usd": 0})
        for name, done, logged in (
            ("stderr", mock.Mock(returncode=1, stdout=error, stderr="boom\n"), "claude exited 1: boom"),
            ("an error in the json", mock.Mock(returncode=1, stdout=error, stderr=""), "claude exited 1: error_during_execution: Credit balance is too low"),
            ("a list of errors", mock.Mock(returncode=1, stdout=json.dumps({"subtype": "error_during_execution", "errors": ["no tokens"]}), stderr=""),
             'claude exited 1: error_during_execution: ["no tokens"]'),
            ("no json", mock.Mock(returncode=1, stdout="x" * 500, stderr=""), "claude exited 1: " + "x" * 300),
        ):
            with self.subTest(name):
                log = self.home / "live" / "drain.log"
                log.unlink(missing_ok=True)
                with mock.patch("subprocess.run", return_value=done):
                    live.run_claude("SECRET PROMPT", str(self.map))
                line = log.read_text().strip().split(" ", 1)[1]
                self.assertEqual(line, logged)
                self.assertNotIn("SECRET PROMPT", line)

    def test_a_run_that_fails_leaves_the_map_and_tries_again_later(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)
        before = (self.map / "pieces.json").read_text()
        self.assertEqual(live.drain_once(lambda prompt, folder: False), (1, True))
        self.assertEqual((self.map / "pieces.json").read_text(), before)
        self.assertEqual(self.registry()["failures"], 1)
        self.assertEqual(live.drain_once(lambda prompt, folder: False), (0, True), "not before its retry time")

    def test_a_run_that_was_refused_or_stopped_at_its_own_budget_is_given_up_at_once_and_is_not_tried_again(self):
        refusal = mock.Mock(returncode=0, stderr="", stdout=json.dumps({"result": "I could not", "total_cost_usd": 0.2,
                                                                         "permission_denials": [{"tool_name": "Bash", "tool_input": {}}]}))
        over_budget = mock.Mock(returncode=1, stderr="", stdout=json.dumps({"subtype": "error_max_budget_usd", "is_error": True, "total_cost_usd": 1.0}))
        for done, why in ((refusal, "refused"), (over_budget, "error_max_budget_usd")):
            with self.subTest(why=why):
                self.say({"type": "user", "message": {"content": f"Hello {why}"}})
                self.notice(final=True)
                with mock.patch("subprocess.run", return_value=done) as run:
                    for later in range(1, 5): live.drain_once(live.run_claude, now=time.time() + 1000 * later)
                self.assertEqual(len([c for c in run.call_args_list if c.args[0][1] == "-p"]), 1, "the same cause would stop the next run too: no second attempt, no retry")
                seq = json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())["seq"]
                entry = self.registry()
                self.assertEqual((entry["done_seq"], entry.get("failures", 0), entry.get("retry_at", 0)), (seq, 0, 0))
                self.assertIn(why, (self.home / "live" / "drain.log").read_text())

    def test_a_busy_machine_holds_the_updates_without_counting_a_failure_and_a_calm_one_runs_them(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)
        runner = self.edit(lambda src: src.update(title="Changed"))
        busy = lambda: "load 40 on 10 cores"
        self.assertEqual(live.drain_once(runner, pressure=busy), (0, True), "the update waits: the notice is kept")
        self.assertEqual(live.drain_once(runner, pressure=busy), (0, True))
        self.assertEqual((runner.prompts, self.registry().get("failures", 0)), ([], 0))
        self.assertEqual((self.home / "live" / "drain.log").read_text().count("busy"), 1, "said once, not at every look")
        self.assertEqual(live.drain_once(runner, pressure=lambda: None), (1, False))
        self.assertEqual(len(runner.prompts), 1)

    def test_the_status_of_a_busy_machine_is_cleared_when_the_drainer_leaves_so_the_app_never_keeps_saying_it(self):
        status = self.home / "live" / "status.json"
        status.parent.mkdir(parents=True, exist_ok=True)
        status.write_text(json.dumps({"busy": "load 40 on 10 cores"}))  # what a drainer that died while the machine was busy left
        self.assertEqual(live.drain(str(self.base), sleep=lambda seconds: None), 0)
        self.assertIsNone(json.loads(status.read_text())["busy"])

    def test_a_part_that_is_given_up_goes_to_the_dead_letters_with_its_text_and_why_and_can_be_put_back(self):
        sid = SESSION["session_id"]
        self.say({"type": "user", "message": {"content": "Hello dead letter"}})
        self.notice(final=True)
        refusal = mock.Mock(returncode=0, stderr="", stdout=json.dumps({"result": "I could not", "total_cost_usd": 0.2, "permission_denials": [{"tool_name": "Bash", "tool_input": {}}]}))
        with mock.patch("subprocess.run", return_value=refusal):
            live.drain_once(live.run_claude)
        dead = self.home / "live" / "dead"
        [name] = os.listdir(dead)
        letter = json.loads((dead / name).read_text())
        self.assertEqual((letter["session"], letter["folder"]), (sid, str(self.map)))
        self.assertIn("refused", letter["why"])
        self.assertNotIn("Hello dead letter", json.dumps(letter), "the conversation stays in the transcript, not in a second file")
        self.assertGreaterEqual(letter["from_offset"], 0)

        spawned = []
        live.retry_dead(str(self.base), name, spawn=spawned.append)
        entry = self.registry()
        self.assertEqual((entry["offset"], os.listdir(dead), len(spawned)), (letter["from_offset"], [], 1), "the text is read again by a final update")
        queue = json.loads((self.home / "live" / "queue" / f"{sid}.json").read_text())
        self.assertGreater(queue["final_seq"], entry["done_seq"])

    def test_a_run_whose_clock_jumped_past_its_timeout_was_a_sleep_of_the_machine_and_is_not_counted_as_a_failure(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)
        clock = [time.time()]
        def asleep(prompt, folder):  # the Mac slept in the middle of the run: the clock went on, the timeout of the run did not, and the run failed when it woke
            clock[0] += 120  # well under the timeout of the run: the clock and the monotonic time of the run still part
            return False
        with mock.patch.object(live.time, "time", lambda: clock[0]):
            for _ in range(live.MAX_FAILURES + 1):
                live.drain_once(asleep, now=clock[0] + 100_000)
        entry = self.registry()
        self.assertEqual(entry.get("failures", 0), 0, "a sleep is not a failure of the update")
        self.assertGreater(entry.get("retry_at", 0), 0, "it is tried again later")
        self.assertFalse((self.home / "live" / "dead").exists(), "and it never becomes a dead letter")
        self.assertIn("slept", (self.home / "live" / "drain.log").read_text())

    def test_a_part_that_failed_three_times_is_a_dead_letter_and_one_that_failed_less_is_not(self):
        self.say({"type": "user", "message": {"content": "Hello again"}})
        self.notice(final=True)
        now = time.time()
        live.drain_once(lambda prompt, folder: False, now=now)
        self.assertFalse((self.home / "live" / "dead").exists(), "one failure is only retried")
        for later in (1, 2): live.drain_once(lambda prompt, folder: False, now=now + 1000 * later)
        [name] = os.listdir(self.home / "live" / "dead")
        letter = json.loads((self.home / "live" / "dead" / name).read_text())
        self.assertEqual(letter["attempts"], live.MAX_FAILURES)

    def test_the_second_attempt_of_an_update_does_not_start_when_the_first_one_spent_the_budget_of_the_day(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)
        (self.home / "live" / "control.json").write_text(json.dumps({"budget_usd": 1}))
        broken = self.edit(lambda src: src["edges"].append({"from": "session", "to": "nowhere"}))
        costly = lambda prompt, folder: (broken(prompt, folder), 1.0)  # the builder refuses the edit; the run cost all of the day's budget
        live.drain_once(costly)
        self.assertEqual(len(broken.prompts), 1, "the budget of the day is reached: the run that is told what was wrong does not start")

        (self.home / "live" / "control.json").unlink()  # no budget chosen: nothing stops the run that is told what was wrong
        very_costly = lambda prompt, folder: (broken(prompt, folder), 12.0)  # more than the old default of US$10
        live.drain_once(very_costly, now=time.time() + 1000)
        self.assertEqual(len(broken.prompts), 3)

    def test_a_map_that_is_not_valid_json_is_put_back_from_its_last_build_and_an_error_never_leaves_it_broken(self):
        good = (self.map / "pieces.json").read_text()
        (self.map / "pieces.json").write_text(good[:-3])  # broken, as the model left one
        live._recover(str(self.map))
        self.assertEqual(self.source()["title"], json.loads(good)["title"])

        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)

        def corrupt(prompt, folder):
            (self.map / "pieces.json").write_text("{ broken")
            raise RuntimeError("the runner fell over")
        entry = self.registry()
        q = json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())
        with self.assertRaises(RuntimeError): live._update(SESSION["session_id"], entry, q, corrupt)
        self.assertEqual(self.source()["title"], json.loads(good)["title"], "the file is back as it was")

    def test_the_lists_stay_small_the_overflow_goes_to_an_archive_and_pinned_items_stay(self):
        total = live.LIMITS["decisions"] + 4
        decisions = [{"id": f"d{i}", "title": f"D{i}", "why": "w", "nodes": ["session"], "evidence": "deduced"} for i in range(total)]
        decisions[0]["pinned"] = True
        decisions[3].update(status="replaced", replaced_by="d4")
        decisions[4].update(status="replaced", replaced_by=f"d{total - 1}")
        source = {"decisions": decisions, "risks": [{"id": "r", "title": "t", "severity": "high", "why": "w", "nodes": ["session"], "evidence": "deduced", "decision": "d3"}],
                  "glossary": [], "cards": [], "walkthroughs": [{"id": "w", "title": "W", "steps": [{"piece": "session", "title": str(i), "note": ""} for i in range(40)]}]}
        moved = live.compact(source)
        kept = [d["id"] for d in source["decisions"]]
        self.assertEqual(len(kept), live.LIMITS["decisions"])
        self.assertIn("d0", kept, "pinned stays however old")
        self.assertNotIn("d3", kept)  # replaced ones go first
        self.assertNotIn("decision", source["risks"][0], "a reference to a decision that left is cleared")
        self.assertEqual(len(source["walkthroughs"][0]["steps"]), live.MAX_STEPS_PER_WALKTHROUGH)
        self.assertEqual({k: len(v) for k, v in moved.items()}, {"decisions": 4, "steps": 34})
        live._archive(str(self.map), moved)
        self.assertEqual(len(json.loads((self.map / "pieces.archive.json").read_text())["decisions"]), 4)

    def test_an_overflow_is_taken_from_the_subject_with_most_items_so_no_subject_is_emptied(self):
        def item(id, *tags, **more): return {"id": id, "title": id, "why": "w", "nodes": ["session"], "evidence": "deduced", **({"tags": list(tags)} if tags else {}), **more}
        # the first tag is the subject; "pr" is the older subject, "ci" the one with most items, "u" has no tag
        decisions = [item("pr0", "pr", status="replaced", replaced_by="ci13"), item("pr1", "pr"), item("pr2", "pr"),
                     item("ci0", "ci", pinned=True), *[item(f"ci{i}", "ci") for i in range(1, 14)], item("u")]
        self.assertEqual(len(decisions), live.LIMITS["decisions"] + 3)
        risks = [item("rp0", "pr", severity="high"), item("rp1", "pr", severity="low"),
                 *[item(f"rc{i}", "ci", severity="low" if i == 5 else "medium") for i in range(11)]]
        self.assertEqual(len(risks), live.LIMITS["risks"] + 1)
        source = {"decisions": decisions, "risks": risks}

        moved = live.compact(source)

        self.assertEqual([d["id"] for d in moved["decisions"]], ["pr0", "ci1", "ci2"], "the replaced one first, then the oldest of the biggest subject; the pinned one stays")
        self.assertEqual([d["id"] for d in source["decisions"]][:2], ["pr1", "pr2"], "the older subject keeps what it had")
        self.assertIn("u", [d["id"] for d in source["decisions"]], "what has no tag stays")
        self.assertEqual([r["id"] for r in moved["risks"]], ["rc5"], "inside the biggest subject the low risk goes first")

    def test_when_a_list_is_over_its_limit_the_finished_go_before_the_active_oldest_confirmed_first_and_pinned_items_stay(self):
        def item(id, **more): return {"id": id, "title": id, "why": "w", "nodes": ["session"], "evidence": "deduced", **more}
        # the order they must leave in: replaced, then done (no date counts as oldest), then outdated; the oldest active one stays to the end
        decisions = lambda: [item("a1", confirmed="2026-01-01"), item("a2", confirmed="2026-02-01"), item("a3", confirmed="2026-06-01"),
                             item("C", status="done", confirmed="2026-05-01"), item("D", status="done", confirmed="2026-02-01"), item("U", status="done"),
                             item("B", status="outdated", confirmed="2026-03-01"), item("R", status="replaced", replaced_by="a3", confirmed="2026-04-01"),
                             item("P", status="done", confirmed="2025-01-01", pinned=True)]
        for limit, gone in ((8, ["R"]), (7, ["R", "U"]), (6, ["R", "U", "D"]), (5, ["R", "U", "D", "C"]), (4, ["R", "U", "D", "C", "B"])):
            with mock.patch.dict(live.LIMITS, {"decisions": limit}):
                moved = live.compact({"decisions": decisions()})
            self.assertEqual(sorted(d["id"] for d in moved["decisions"]), sorted(gone), f"limit {limit}")
        # a risk: finished ones first whatever their severity, done before outdated, the active ones last
        risks = [item("ah", severity="high", confirmed="2026-01-01"), item("al", severity="low", confirmed="2026-01-01"),
                 item("O", severity="medium", status="outdated", confirmed="2026-02-01"), item("D1", severity="high", status="done", confirmed="2026-05-01"),
                 item("D2", severity="low", status="done", confirmed="2026-03-01"), item("RP", severity="low", status="done", confirmed="2025-01-01", pinned=True)]
        for limit, gone in ((5, ["D2"]), (4, ["D2", "D1"]), (3, ["D2", "D1", "O"])):
            with mock.patch.dict(live.LIMITS, {"risks": limit}):
                moved = live.compact({"risks": [dict(r) for r in risks]})
            self.assertEqual(sorted(r["id"] for r in moved["risks"]), sorted(gone), f"limit {limit}")

    def test_the_session_walkthrough_is_not_kept_because_the_changes_view_holds_the_history(self):
        steps = [{"piece": "session", "title": "one", "note": ""}, {"piece": "session", "title": "two", "note": ""}]
        source = {"walkthroughs": [{"id": "sesion", "title": "Qué pasó", "steps": steps}, {"id": "other", "title": "O", "steps": steps}]}
        moved = live.compact(source)
        self.assertEqual([t["id"] for t in source["walkthroughs"]], ["other"])
        self.assertEqual(moved["steps"], steps)

    def test_a_map_keeps_the_three_newest_walkthroughs_and_six_newest_steps_in_each_and_archives_what_it_cuts(self):
        def tour(id, count): return {"id": id, "title": id, "steps": [{"piece": "session", "title": f"{id}-{i}", "note": ""} for i in range(count)]}
        cases = {  # name: (walkthroughs in, ids kept, the walkthroughs archived whole, the steps archived)
            "more than 3 walkthroughs": ([tour(f"w{i}", 2) for i in range(1, 6)], ["w3", "w4", "w5"], ["w1", "w2"], []),
            "more than 6 steps in one": ([tour("w", 10)], ["w"], [], ["w-0", "w-1", "w-2", "w-3"]),
            "an old walkthrough with many steps goes whole, its steps are not counted twice": ([tour("a", 8), tour("b", 2), tour("c", 2), tour("d", 2)], ["b", "c", "d"], ["a"], []),
            "the session walkthrough goes first and does not take a place": ([tour("sesion", 2), tour("x", 2), tour("y", 2), tour("z", 2)], ["x", "y", "z"], [], ["sesion-0", "sesion-1"]),
            "within the caps": ([tour("p", 6), tour("q", 6), tour("r", 6)], ["p", "q", "r"], [], []),
        }
        for name, (given, kept, whole, steps) in cases.items():
            with self.subTest(name):
                (self.map / "pieces.archive.json").unlink(missing_ok=True)
                source = {"walkthroughs": json.loads(json.dumps(given))}
                moved = live.compact(source)
                self.assertEqual([t["id"] for t in source["walkthroughs"]], kept)
                self.assertTrue(all(len(t["steps"]) <= 6 for t in source["walkthroughs"]))
                self.assertEqual([t["id"] for t in moved.get("walkthroughs", [])], whole)
                self.assertEqual([s["title"] for s in moved.get("steps", [])], steps)
                if name == "more than 6 steps in one": self.assertEqual([s["title"] for s in source["walkthroughs"][0]["steps"]], ["w-4", "w-5", "w-6", "w-7", "w-8", "w-9"])
                if name == "within the caps": self.assertEqual((moved, source["walkthroughs"]), ({}, given))
                live._archive(str(self.map), moved)
                archived = json.loads((self.map / "pieces.archive.json").read_text()) if moved else {}
                self.assertEqual(archived, moved)

    def test_the_walkthrough_the_story_names_is_kept_whole_whatever_its_id_and_takes_no_place_among_the_three_newest(self):
        def tour(id, count): return {"id": id, "title": id, "steps": [{"piece": "session", "title": f"{id}-{i}", "note": ""} for i in range(count)]}
        cases = {  # name: (walkthroughs in, the story's flow, ids kept, steps kept in the story, the walkthroughs archived whole, the steps archived)
            "a story of 10 steps is not cut and the others are cut to 6 as if it were not there": ([tour("w", 10), tour("a", 8)], "w", ["w", "a"], 10, [], ["a-0", "a-1"]),
            "the oldest story of 5 walkthroughs is not archived and the others keep their 3 newest": ([tour("s", 2), *[tour(f"w{i}", 2) for i in range(1, 5)]], "s", ["s", "w2", "w3", "w4"], 2, ["w1"], []),
            "a story called sesion is not dropped as the session walkthrough": ([tour("sesion", 8), tour("x", 2)], "sesion", ["sesion", "x"], 8, [], []),
        }
        for name, (given, flow, kept, story_steps, whole, steps) in cases.items():
            with self.subTest(name):
                source = {"walkthroughs": json.loads(json.dumps(given)), "story": {"flow": flow, "claim": "A claim"}}
                moved = live.compact(source)
                self.assertEqual([t["id"] for t in source["walkthroughs"]], kept)
                self.assertEqual(len(next(t for t in source["walkthroughs"] if t["id"] == flow)["steps"]), story_steps)
                self.assertEqual([t["id"] for t in moved.get("walkthroughs", [])], whole)
                self.assertEqual([s["title"] for s in moved.get("steps", [])], steps)

    def test_what_the_model_removes_is_archived_and_a_pinned_item_is_put_back(self):
        source = self.source()
        source["decisions"] = [{"id": "old", "title": "Old", "why": "w", "nodes": ["session"], "evidence": "deduced"}]
        source["risks"] = [{"id": "fixed", "title": "Fixed", "severity": "low", "why": "w", "nodes": ["session"], "evidence": "deduced"},
                           {"id": "mine", "title": "Mine", "severity": "low", "why": "w", "nodes": ["session"], "evidence": "deduced", "pinned": True}]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "The risk is fixed"}})
        self.notice(final=True)

        def prune(src):
            src["decisions"], src["risks"] = [], []
        self.assertEqual(live.drain_once(self.edit(prune)), (1, False))
        self.assertEqual([r["id"] for r in self.source()["risks"]], ["mine"])
        archive = json.loads((self.map / "pieces.archive.json").read_text())
        self.assertEqual(([d["id"] for d in archive["decisions"]], [r["id"] for r in archive["risks"]]), (["old"], ["fixed"]))

    def test_an_accepted_update_dates_what_is_new_or_changed_keeps_the_date_of_the_rest_and_replaces_a_date_the_run_got_wrong(self):
        def node(id, **more): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", **more}
        def item(id, **more): return {"id": id, "title": id, "why": "w", "nodes": ["session"], "evidence": "deduced", **more}
        before = "2026-05-01"
        source = self.source()
        source["nodes"] += [node("unchanged", confirmed=before), node("changed", confirmed=before)]
        source["decisions"] = [item(i, confirmed=before) for i in ("kept", "reconfirmed", "malformed", "future", "changed-with-date")] + [item("undated")]
        source["risks"] = [item(i, severity="low", confirmed=before) for i in ("risk-kept", "risk-changed", "risk-done")]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)

        def change(src):
            by = {x["id"]: x for kind in ("nodes", "decisions", "risks") for x in src[kind]}
            by["changed"]["summary"] = "Now it does more"
            by["reconfirmed"]["confirmed"] = "2026-06-10"  # the run says it still holds: nothing else changed
            by["malformed"]["confirmed"] = "yesterday"
            by["future"]["confirmed"] = "2999-01-01"
            by["changed-with-date"].update(why="Another reason", confirmed="2026-06-01")
            by["risk-changed"]["why"] = "Another reason"
            by["risk-done"]["status"] = "done"
            src["decisions"] += [item("new"), item("new-malformed", confirmed="soon")]
        with self.frozen_today("2026-06-15"):
            self.assertEqual(live.drain_once(self.edit(change)), (1, False))
        today = "2026-06-15"
        dates = {x["id"]: x.get("confirmed") for kind in ("nodes", "decisions", "risks") for x in self.source()[kind]}
        self.assertEqual(dates, {
            "session": today, "unchanged": before, "changed": today,  # a node with no date gets one the first time the program sees it
            "kept": before, "reconfirmed": "2026-06-10", "malformed": before, "future": before, "changed-with-date": today, "undated": today,
            "new": today, "new-malformed": today,
            "risk-kept": before, "risk-changed": today, "risk-done": today})

    def test_an_accepted_update_archives_the_done_and_outdated_that_nobody_confirmed_for_two_weeks_and_nothing_that_is_still_pointed_at(self):
        def item(id, **more): return {"id": id, "title": id, "why": "w", "nodes": ["session"], "evidence": "deduced", **more}
        source = self.source()
        source["nodes"].append({"id": "legacy", "view": "Sesión", "type": "service", "title": "legacy", "summary": "s", "status": "outdated", "confirmed": "2026-03-07"})
        source["decisions"] = [
            item("old", status="done", confirmed="2026-05-31"),  # 15 days before 2026-06-15: leaves
            item("edge", status="done", confirmed="2026-06-01"),  # 14 days: stays, it is "more than"
            item("mine", status="done", confirmed="2026-03-07", pinned=True), item("active", confirmed="2026-03-07"),
            item("nodate", status="done"),  # no date: gets today, so it is not old
            item("target", status="done", confirmed="2026-05-16"), item("was", status="replaced", replaced_by="target", confirmed="2026-03-07"),
            item("just-done", confirmed="2026-04-16")]  # the run finishes it now: it was confirmed long ago, but this update changed it
        source["risks"] = [item("gone", severity="low", status="outdated", confirmed="2026-05-16"),
                           item("points", severity="low", decision="old", confirmed="2026-06-10")]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)

        def finish(src): next(d for d in src["decisions"] if d["id"] == "just-done")["status"] = "done"
        with self.frozen_today("2026-06-15"):
            self.assertEqual(live.drain_once(self.edit(finish)), (1, False))
        kept = self.source()
        self.assertEqual([d["id"] for d in kept["decisions"]], ["edge", "mine", "active", "nodate", "target", "was", "just-done"])
        self.assertEqual([r["id"] for r in kept["risks"]], ["points"])
        self.assertNotIn("decision", kept["risks"][0], "the risk does not point at a decision that left")
        self.assertIn("legacy", [n["id"] for n in kept["nodes"]], "a node is never archived")
        dates = {d["id"]: d["confirmed"] for d in kept["decisions"]}
        self.assertEqual((dates["nodate"], dates["just-done"], dates["edge"]), ("2026-06-15", "2026-06-15", "2026-06-01"))
        archive = json.loads((self.map / "pieces.archive.json").read_text())
        self.assertEqual(({k: [x["id"] for x in v] for k, v in archive.items()}), {"decisions": ["old"], "risks": ["gone"]})

    def test_the_last_update_of_a_session_asks_for_a_consolidation_and_a_normal_one_does_not(self):
        self.say({"type": "user", "message": {"content": "One " + "x" * live.MIN_DELTA_CHARS}})
        self.notice()
        normal = self.edit(lambda src: None)
        live.drain_once(normal, now=time.time() + live.IDLE_SECONDS + 1)
        self.say({"type": "user", "message": {"content": "Two"}})
        self.notice(final=True)
        last = self.edit(lambda src: None)
        live.drain_once(last)
        self.assertNotIn("final update", normal.prompts[0])
        self.assertIn("final update", last.prompts[0])

    def test_a_final_notice_applies_to_one_update_only(self):
        self.say({"type": "user", "message": {"content": "One"}})
        self.notice(final=True)
        live.drain_once(self.edit(lambda src: None))
        self.say({"type": "user", "message": {"content": "Two " + "x" * live.MIN_DELTA_CHARS}})
        self.notice()
        later = self.edit(lambda src: None)
        self.assertEqual(live.drain_once(later), (0, True), "an ordinary notice waits for the quiet time")
        live.drain_once(later, now=time.time() + live.IDLE_SECONDS + 1)
        self.assertNotIn("final update", later.prompts[0])

    def test_what_the_builder_would_refuse_is_dropped_by_code_and_not_sent_back_to_the_model(self):
        source = self.source()
        source["nodes"][0]["code"] = [{"path": "a.py"}, {"path": "b.py", "pattern": "("}, {"path": "c.py", "pattern": "^def "}]
        source["nodes"][0]["facts"] = [{"k": "only key"}, {"k": "a", "v": "b"}]
        live.sanitize(source)
        self.assertEqual(source["nodes"][0]["code"], [{"path": "c.py", "pattern": "^def "}])
        self.assertEqual(source["nodes"][0]["facts"], [{"k": "a", "v": "b"}])

    def test_a_long_transcript_of_a_session_that_began_before_its_map_starts_from_its_end(self):
        with open(self.transcript, "w") as f:
            for i in range(4000): f.write(json.dumps({"type": "user", "message": {"content": f"line {i} " + "x" * 200}}) + "\n")
        start = live.start_offset(str(self.transcript))
        self.assertGreater(start, 0)
        text = live.condense(str(self.transcript), start)[0]
        self.assertTrue(text.startswith("PERSON: line "), "it starts at a whole line")
        self.assertNotIn("line 0 ", text)
        self.assertGreater(int(text.split()[2]), 3000)

    def test_a_pause_and_an_unfollowed_session_are_not_read_and_the_budget_of_the_day_stops_the_runs(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice(final=True)
        runner = self.edit(lambda src: src.update(title="Changed"))
        sid = SESSION["session_id"]
        (self.home / "live" / "control.json").write_text(json.dumps({"follow": {sid: False}}))
        self.assertEqual(live.drain_once(runner), (0, False))
        self.assertEqual((runner.prompts, self.registry()["done_seq"] > 0, self.registry()["offset"] > 0), ([], True, True))

        self.say({"type": "user", "message": {"content": "More"}})
        self.notice(final=True)
        (self.home / "live" / "control.json").write_text(json.dumps({"paused": True}))
        self.assertEqual(live.drain_once(runner), (0, False))
        self.assertEqual(runner.prompts, [])

        (self.home / "live" / "control.json").write_text(json.dumps({"budget_usd": 1}))
        self.say({"type": "user", "message": {"content": "Again"}})
        self.notice(final=True)
        costly = lambda prompt, folder: (runner(prompt, folder), 0.6)
        self.assertEqual(live.drain_once(costly), (1, False))
        self.say({"type": "user", "message": {"content": "And again"}})
        self.notice(final=True)
        self.assertEqual(live.drain_once(costly), (1, False))
        self.say({"type": "user", "message": {"content": "Once more"}})
        self.notice(final=True)
        self.assertEqual(live.drain_once(costly), (0, False), "US$1.2 spent of US$1: no more runs today")
        entry = self.registry()
        self.assertEqual((live.spend_today()["usd"], entry["spent"], entry["runs"]), (1.2, 1.2, 2))

        (self.home / "live" / "control.json").write_text("{}")  # no budget chosen: the spend of the day stops nothing
        very_costly = lambda prompt, folder: (runner(prompt, folder), 12.0)  # more than the old default of US$10
        for text in ("No limit", "Still no limit"):
            self.say({"type": "user", "message": {"content": text}})
            self.notice(final=True)
            self.assertEqual(live.drain_once(very_costly), (1, False))

    def test_a_long_stretch_of_conversation_takes_more_than_one_update_and_ends_when_it_is_read(self):
        self.say(*[{"type": "user", "message": {"content": "y" * 2400}} for _ in range(30)])  # 72,000 characters: over the limit of one update
        self.notice(final=True)
        runner = self.edit(lambda src: None)
        self.assertEqual(live.drain_once(runner), (1, True), "the first update leaves something unread, so the session still waits")
        self.assertEqual(live.drain_once(runner)[0], 1)
        self.assertEqual(live.drain_once(runner), (0, False), "all of it was read")
        self.assertEqual(len(runner.prompts), 2)

    def test_a_notice_that_arrives_while_the_drainer_updates_another_session_is_processed_before_it_leaves(self):
        later = {**SESSION, "session_id": "1b7c0184-0d09-4856-85c5-e5c5fb93f123", "transcript_path": str(Path(self.tmp.name) / "later.jsonl")}
        live.ensure(str(self.base), later)  # registered after the session of setUp, so a pass in order has already gone by it
        self.say({"type": "user", "message": {"content": "Hello from the first session"}})
        Path(later["transcript_path"]).write_text(json.dumps({"type": "user", "message": {"content": "Hello from the later one"}}) + "\n")
        live.notify(str(self.base), later, final=True, spawn=lambda base: None)
        runs = []

        def runner(prompt, folder):
            runs.append(folder)
            if len(runs) == 1:  # the session of setUp has no notice yet: the drainer runs the later one first
                live.notify(str(self.base), self.session, final=True, spawn=lambda base: None)
            return True

        live.drain(runner=runner, sleep=lambda seconds: None)
        queue = json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())
        self.assertEqual((self.registry().get("done_seq", 0), len(runs)), (queue["seq"], 2))

    def test_the_app_can_ask_for_an_update_now(self):
        self.say({"type": "user", "message": {"content": "Hello"}})
        self.notice()
        started = []
        live.request_update(str(self.base), SESSION["session_id"], spawn=started.append)
        queue = json.loads((self.home / "live" / "queue" / f"{SESSION['session_id']}.json").read_text())
        self.assertEqual((queue["seq"], queue["final"], len(started)), (2, True, 1))
        with self.assertRaises(ValueError): live.request_update(str(self.base), "unknown", spawn=started.append)

    def test_every_call_of_the_runner_leaves_a_record_that_tells_a_run_that_changed_the_map_from_one_that_did_not(self):
        keys = {"at", "session", "final", "delta", "cost", "ok", "changed", "seconds", "attempt"}
        unchanged = self.edit(lambda src: None)  # it writes the file again, in another format, with the same content
        self.say({"type": "user", "message": {"content": "x" * 1500}})
        self.notice(final=True)
        live.drain_once(lambda prompt, folder: (unchanged(prompt, folder), 0.25))
        self.say({"type": "user", "message": {"content": "y" * 1500}})
        self.notice()
        live.drain_once(self.edit(lambda src: src.update(title="Another title")), now=self.quiet())
        self.say({"type": "user", "message": {"content": "z" * 1500}})
        self.notice()
        live.drain_once(self.edit(lambda src: src["edges"].append({"from": "session", "to": "nowhere"})), now=self.quiet())

        records = self.runs_log()
        self.assertEqual(len(records), 4, "one record for each call of the runner: two accepted runs and the two attempts the builder refused")
        first, second, *refused = records
        for record in (first, second, *refused): self.assertEqual(set(record), keys)
        self.assertEqual((first["session"], first["final"], first["delta"], first["cost"], first["ok"], first["changed"], first["attempt"]),
                         ("0a6b0073", True, 1508, 0.25, True, False, 1))
        self.assertEqual((second["final"], second["delta"], second["cost"], second["ok"], second["changed"], second["attempt"]), (False, 1508, 0, True, True, 1))
        self.assertTrue(all(isinstance(r["at"], str) and r["seconds"] >= 0 for r in (first, second, *refused)))
        self.assertEqual([(r["attempt"], r["ok"], r["changed"]) for r in refused], [(1, False, True), (2, False, True)], "the builder refused both: two records, none accepted")

    def test_a_thin_notice_is_held_without_losing_its_text_and_a_final_notice_runs_whatever_its_size(self):
        seen = []
        runner = self.read_delta(seen)
        self.say({"type": "user", "message": {"content": "a" * 600}})
        self.notice()
        self.assertEqual(live.drain_once(runner, now=self.quiet())[1], False, "the notice is seen: the drainer can leave")
        self.assertEqual((seen, self.registry()["done_seq"]), ([], 1))

        self.say({"type": "user", "message": {"content": "b" * 600}})  # 600 alone is thin, with the first it is enough
        self.notice()
        live.drain_once(runner, now=self.quiet())
        self.assertEqual(seen, [f"PERSON: {'a' * 600}\n\nPERSON: {'b' * 600}"], "one run reads all the text that was held")

        self.say({"type": "user", "message": {"content": "c" * 50}})
        self.notice(final=True)
        live.drain_once(runner)
        self.assertEqual(seen[1:], [f"PERSON: {'c' * 50}"], "a final notice runs even with a few characters")
        self.assertEqual([(r.get("skipped"), r["delta"]) for r in self.runs_log()], [("thin", 608), (None, 1218), (None, 58)])

    def test_a_session_at_its_cap_of_the_day_gets_no_run_for_a_notice_that_is_not_final_and_starts_again_the_next_day(self):
        seen = []
        runner = self.read_delta(seen)
        text = lambda letter: {"type": "user", "message": {"content": letter * 1500}}
        with mock.patch.object(live, "MAX_RUNS_PER_DAY", 2):
            for letter in "ab":
                self.say(text(letter))
                self.notice()
                live.drain_once(runner, now=self.quiet())
            self.say(text("c"))
            self.notice()
            live.drain_once(runner, now=self.quiet())
            self.assertEqual((len(seen), self.registry()["done_seq"]), (2, 3), "the third notice is seen and not run")

            self.say(text("d"))
            self.notice(final=True)
            live.drain_once(runner)
            self.assertEqual(seen[2], f"PERSON: {'c' * 1500}\n\nPERSON: {'d' * 1500}", "a final notice runs at the cap and reads what the cap held back")

            self.say(text("e"))
            self.notice()
            live.drain_once(runner, now=self.quiet())
            self.assertEqual(len(seen), 3)

            tomorrow = datetime.date.today() + datetime.timedelta(days=1)
            class Tomorrow(datetime.date):
                today = classmethod(lambda cls: tomorrow)
            with mock.patch.object(live.datetime, "date", Tomorrow):
                self.say(text("f"))
                self.notice()
                live.drain_once(runner, now=self.quiet())
            self.assertEqual(seen[3], f"PERSON: {'e' * 1500}\n\nPERSON: {'f' * 1500}", "a new day: the run happens and reads the text the cap held back")
        self.assertEqual([r.get("skipped") for r in self.runs_log()], [None, None, "cap", None, "cap", None])

    def test_the_command_line_that_the_app_runs_for_an_update_reports_an_unknown_session_and_does_not_crash(self):
        err = io.StringIO()
        with contextlib.redirect_stderr(err):
            self.assertEqual(flowmap.main(["live", str(self.base), "--update", "unknown"]), 1)
        self.assertIn("unknown", err.getvalue())

    def lint(self):
        out = io.StringIO()
        with self.frozen_today("2026-06-15"), contextlib.redirect_stdout(out):
            code = flowmap.main(["pieces", str(self.map), "--lint"])
        return code, out.getvalue().splitlines()

    def checkpoint_lines(self, prompt):
        """The item lines of the Checkpoint block of a prompt, or [] when it has none."""
        block = next((p for p in prompt.split("\n\n") if p.startswith("Checkpoint")), "")
        return block.splitlines()[1:]

    def test_the_lint_command_and_the_update_prompt_report_the_same_weak_spots_and_the_run_record_counts_how_many_still_hold(self):
        def item(id, title=None, **more): return {"id": id, "title": title or id, "why": "w", "nodes": ["session"], "evidence": "deduced", **more}
        old = "2026-04-01"
        source = self.source()
        source["nodes"][0]["confirmed"] = "2026-06-10"
        (self.map / "pieces.json").write_text(json.dumps(source))
        code, lines = self.lint()
        self.assertEqual(code, 0)
        self.assertEqual(len(lines), 1)
        self.assertIn("no findings", lines[0].lower())
        healthy = self.edit(lambda src: None)
        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(healthy), (1, False))
        self.assertNotIn("Checkpoint", healthy.prompts[0], "a map with nothing to say gets no block")

        source = self.source()
        source["nodes"].append({"id": "lone", "view": "Sesión", "type": "service", "title": "lone", "summary": "s", "confirmed": "2026-06-10"})
        source["nodes"].append({"id": "resumen", "view": "Sesión", "type": "note", "title": "Resumen", "summary": "s", "confirmed": "2026-06-10"})
        source["nodes"].append({"id": "ancient", "view": "Sesión", "type": "service", "title": "ancient", "summary": "s", "status": "done", "confirmed": old})  # not newer than old1-3: no drift
        source["edges"].append({"from": "session", "to": "ancient", "label": "touches", "kind": "ref"})
        source["decisions"] = [item("old1", "Use Postgres", nodes=["ancient"], confirmed=old), item("old2", "use postgres", nodes=["ancient"], confirmed=old),
                               item("old3", nodes=["ancient"], confirmed=old), item("undated1")]
        (self.map / "pieces.json").write_text(json.dumps(source))
        code, lines = self.lint()
        self.assertEqual(code, 0, "the lint is advice: it never fails")
        for kind, id in [("stale", "old1"), ("stale", "old2"), ("stale", "old3"), ("duplicate", "old2"), ("orphan", "lone"), ("undated", "undated1")]:
            self.assertTrue(any(kind in line and id in line for line in lines[:-1]), f"no line for {kind} {id}: {lines}")
        self.assertEqual(len(lines), 7, "one line for each finding and a final count")
        self.assertIn("6", lines[-1])

        def fix(src):
            next(d for d in src["decisions"] if d["id"] == "old1")["why"] = "Another reason"  # a changed item is confirmed today
            src["edges"].append({"from": "session", "to": "lone", "label": "touches", "kind": "ref"})
        runner = self.edit(fix)
        self.say({"type": "user", "message": {"content": "Go on again"}})
        self.notice(final=True)
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(runner), (1, False))
        block = self.checkpoint_lines(runner.prompts[0])
        self.assertEqual(len(block), 4, "four items: old2 is stale and a duplicate and has one line; undated is for the lint only")
        for id in ("old1", "old2", "old3", "lone"): self.assertEqual(sum(id in line for line in block), 1, f"{id}: {block}")
        first, second = self.runs_log()
        self.assertNotIn("unresolved", first, "a run with no block has the old keys")
        self.assertEqual((second["ok"], second["unresolved"]), (True, 2), "old2 and old3 are still stale; old1 and lone were fixed")

    def test_an_accepted_update_leaves_the_items_to_revisit_in_the_registry_and_the_next_prompt_shows_them_first_and_at_most_five_lines(self):
        def node(id, **more): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", **more}
        def item(id, nodes, confirmed): return {"id": id, "title": id, "why": "w", "nodes": nodes, "evidence": "deduced", "confirmed": confirmed}
        source = self.source()
        source["nodes"][0]["confirmed"] = "2026-06-10"
        source["nodes"] += [node("api"), node("db"), node("lone"), node("resumen")]
        source["edges"] = [{"from": "api", "to": "db", "label": "writes", "kind": "call"}]
        source["decisions"] = [item("old", ["api"], "2026-04-01")] + [item(f"stale{i}", ["session"], "2026-04-02") for i in range(1, 5)]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Change the api"}})
        self.notice(final=True)
        change = self.edit(lambda src: next(n for n in src["nodes"] if n["id"] == "api").update(summary="Now it caches"))
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(change), (1, False))
        self.assertEqual(self.registry()["review"], ["decisions/old", "nodes/db"], "what holds the changed node api, oldest first")

        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)
        nothing = self.edit(lambda src: None)
        with self.frozen_today("2026-06-15"), mock.patch.object(live, "CHECKPOINT_LINES_FINAL", live.CHECKPOINT_LINES):  # the notice is final only to make the update run
            self.assertEqual(live.drain_once(nothing), (1, False))
        block = self.checkpoint_lines(nothing.prompts[0])
        self.assertEqual(len(block), 5)
        self.assertTrue("revisit" in block[0] and "nodes/db" in block[0], block)
        self.assertTrue("drift" in block[1] and "decisions/old" in block[1], "old is also stale, but an item has one line, and the finding wins over the revisit line")
        self.assertEqual(sum("decisions/old" in line for line in block), 1)
        self.assertEqual(self.registry()["review"], [], "an accepted update that changed nothing leaves nothing to revisit")

    def test_the_update_prompt_tells_the_run_about_untagged_drift_and_long_items_in_at_most_five_lines_and_an_item_to_revisit_that_has_a_finding_gets_the_finding_line(self):
        def node(id, **more): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", **more}
        link = lambda a, b: {"from": a, "to": b, "label": "touches", "kind": "ref"}
        long_ones = [node(f"long{i}", summary="x" * 201) for i in range(1, 5)]
        source = self.source()
        source["nodes"][0]["confirmed"] = "2026-06-10"
        source["nodes"] += [node("api"), node("db"), node("nb", tags=["b"]), *long_ones]
        source["edges"] = [link("api", "db"), *(link("session", n["id"]) for n in [node("nb"), *long_ones])]
        source["decisions"] = [{"id": "old", "title": "old", "why": "w", "nodes": ["api"], "evidence": "deduced", "confirmed": "2026-04-01", "tags": ["a"]}]
        source["risks"] = [{"id": "r-bare", "title": "r-bare", "severity": "low", "why": "w", "nodes": ["session"], "evidence": "deduced", "confirmed": "2026-06-12"},
                            {"id": "r-drift", "title": "r-drift", "severity": "low", "why": "w", "nodes": ["nb"], "evidence": "deduced", "confirmed": "2026-06-11", "tags": ["a"]}]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Change the api"}})
        self.notice(final=True)
        change = self.edit(lambda src: next(n for n in src["nodes"] if n["id"] == "api").update(summary="Now it caches"))
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(change), (1, False))
        self.assertEqual(self.registry()["review"], ["decisions/old", "nodes/db"])

        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)
        nothing = self.edit(lambda src: None)
        with self.frozen_today("2026-06-15"), mock.patch.object(live, "CHECKPOINT_LINES_FINAL", live.CHECKPOINT_LINES):  # the notice is final only to make the update run
            self.assertEqual(live.drain_once(nothing), (1, False))
        block = self.checkpoint_lines(nothing.prompts[0])
        self.assertEqual(len(block), 5, "five finding lines, though there are four long items and more untagged ones; a session map is not asked for a resumen")
        self.assertEqual([line.split()[1] for line in block], ["untagged", "drift", "long", "untagged", "drift"])
        self.assertFalse(any(line.startswith("- revisit") for line in block), "decisions/old and nodes/db are to revisit, but both have a finding")
        self.assertTrue(block[1].startswith("- drift decisions/old:") and block[3].startswith("- untagged nodes/db:"), block)
        self.assertEqual(self.runs_log()[-1]["unresolved"], 5, "the five finding lines still hold")

    def test_the_update_prompt_asks_for_a_walkthrough_of_a_thread_with_six_pieces_and_none_and_the_line_counts_in_unresolved_until_a_step_names_one_of_them(self):
        def node(id): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", "tags": ["perf"]}
        source = self.source()
        source["nodes"][0]["confirmed"] = "2026-06-10"
        source["nodes"] += [node(f"p{i}") for i in range(6)]
        source["edges"] = [{"from": "session", "to": f"p{i}", "label": "touches", "kind": "ref"} for i in range(6)]
        (self.map / "pieces.json").write_text(json.dumps(source))
        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)
        nothing = self.edit(lambda src: None)
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(nothing), (1, False))
        block = self.checkpoint_lines(nothing.prompts[0])
        self.assertEqual(len(block), 1)
        self.assertTrue(block[0].startswith("- unexplained nodes/p0: "), block)
        self.assertIn("walkthrough", block[0])
        self.assertEqual(self.runs_log()[-1]["unresolved"], 1)

        def explain(src): src["walkthroughs"] = [{"id": "perf", "title": "perf", "steps": [{"piece": "p2", "from": "session", "title": "t", "note": "n"}]}]
        explained = self.edit(explain)
        self.say({"type": "user", "message": {"content": "Go on again"}})
        self.notice(final=True)
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(explained), (1, False))
        self.assertEqual(self.runs_log()[-1]["unresolved"], 0, "a step on a piece of the thread resolved the finding")

    def test_an_unexplained_thread_whose_first_piece_is_to_revisit_still_gets_its_unexplained_line_and_counts_in_unresolved(self):
        def node(id): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", "tags": ["perf"]}
        source = self.source()
        source["nodes"][0]["confirmed"] = "2026-06-10"
        source["nodes"] += [node(f"p{i}") for i in range(6)]
        source["edges"] = [{"from": "session", "to": f"p{i}", "label": "touches", "kind": "ref"} for i in range(6)]
        (self.map / "pieces.json").write_text(json.dumps(source))
        index = self.home / "live" / "index.json"
        registry = json.loads(index.read_text())
        registry[SESSION["session_id"]]["review"] = ["nodes/p0"]
        index.write_text(json.dumps(registry))
        self.say({"type": "user", "message": {"content": "Go on"}})
        self.notice(final=True)
        nothing = self.edit(lambda src: None)
        with self.frozen_today("2026-06-15"): self.assertEqual(live.drain_once(nothing), (1, False))
        block = self.checkpoint_lines(nothing.prompts[0])
        self.assertEqual(len(block), 1, block)
        self.assertTrue(block[0].startswith("- unexplained nodes/p0: "), block)
        self.assertEqual(self.runs_log()[-1]["unresolved"], 1)

    def test_the_checkpoint_block_keeps_three_lines_for_findings_whatever_is_left_to_revisit_and_a_final_update_gets_a_longer_block(self):
        today = datetime.date(2026, 6, 15)
        def node(id, **more): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", **more}
        source = {"nodes": [node("session"), *(node(f"n{i}") for i in range(5)), *(node(f"long{i}", summary="x" * 201) for i in range(9))]}
        source["edges"] = [{"from": "session", "to": n["id"], "label": "touches", "kind": "ref"} for n in source["nodes"][1:]]
        review = [f"nodes/n{i}" for i in range(5)]
        kinds = lambda block: ["finding" if is_finding else "revisit" for _, _, is_finding in block]
        self.assertEqual(kinds(live._checkpoint(source, review, today)), ["revisit"] * 2 + ["finding"] * 3)
        self.assertEqual(kinds(live._checkpoint({**source, "nodes": source["nodes"][:7]}, review, today)), ["revisit"] * 3 + ["finding"] * 2, "n0 has the unexplained finding, so it has no revisit line; a line that no finding needs goes to the review")
        final = live._checkpoint(source, review, today, final=True)
        self.assertEqual((len(final), kinds(final)[:5]), (live.CHECKPOINT_LINES_FINAL, ["revisit"] * 4 + ["finding"]))

    def test_an_item_that_is_to_revisit_and_has_a_finding_gets_the_line_of_the_finding_and_with_several_findings_the_kind_that_comes_first(self):
        today = datetime.date(2026, 6, 15)
        def node(id, **more): return {"id": id, "view": "Sesión", "type": "service", "title": id, "summary": "s", "confirmed": "2026-06-12", **more}
        source = {"nodes": [node("session"), node("a", tags=["x"]), node("b", tags=["y"]), node("n0", tags=["x"]), node("n1", tags=["x"]), node("long0", tags=["x"], summary="x" * 201), node("both", summary="x" * 201)]}
        source["edges"] = [{"from": "session", "to": n["id"], "label": "touches", "kind": "ref"} for n in source["nodes"][1:]]
        review = ["nodes/n0", "nodes/long0", "nodes/both", "nodes/n1"]
        texts = [text.split(":")[0] for text, _, _ in live._checkpoint(source, review, today)]
        self.assertEqual(texts[:2], ["revisit nodes/n0", "revisit nodes/n1"], "the review items with a finding leave their slot to the next one")
        self.assertIn("long nodes/long0", texts)
        self.assertIn("untagged nodes/both", texts, "untagged comes before long in CHECKPOINT_KINDS")
        self.assertNotIn("long nodes/both", texts)
        self.assertFalse(any(t.startswith("revisit") and t.endswith(("long0", "both")) for t in texts), texts)



if __name__ == "__main__":
    unittest.main()
