"""Tests for the task ledger of a live session map: the task list of the session, read by code from its transcript."""
import json
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import tasks  # noqa: E402


def create(use_id, subject, **more):
    return {"type": "assistant", **more, "message": {"content": [{"type": "tool_use", "id": use_id, "name": "TaskCreate", "input": {"subject": subject}}]}}


def created(use_id, number, subject="x"):
    return {"type": "user", "message": {"content": [{"type": "tool_result", "tool_use_id": use_id, "content": f"Task #{number} created successfully: {subject}"}]}}


def update(number, **change):
    return {"type": "assistant", "message": {"content": [{"type": "tool_use", "id": f"u{number}", "name": "TaskUpdate", "input": {"taskId": str(number), **change}}]}}


class TasksTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.folder = Path(self.tmp.name) / "map"
        self.folder.mkdir()
        self.transcript = Path(self.tmp.name) / "session.jsonl"

    def say(self, *lines):
        with open(self.transcript, "a", encoding="utf-8") as f:
            for line in lines: f.write(json.dumps(line) + "\n")

    def advance(self):
        return tasks.advance(str(self.folder), str(self.transcript))

    def test_a_created_task_is_open_and_an_update_completes_renames_or_deletes_it(self):
        self.say(create("a", "Write the parser"), created("a", 1), create("b", "Ship it"), created("b", 2), create("c", "Old idea"), created("c", 3))
        self.assertEqual(self.advance(), [{"id": "1", "subject": "Write the parser", "status": "pending"}, {"id": "2", "subject": "Ship it", "status": "pending"},
                                          {"id": "3", "subject": "Old idea", "status": "pending"}])
        self.say(update(1, status="completed"), update(2, status="in_progress", subject="Ship it to dev"), update(3, status="deleted"), update(9, status="completed"))
        self.assertEqual(self.advance(), [{"id": "1", "subject": "Write the parser", "status": "completed"}, {"id": "2", "subject": "Ship it to dev", "status": "in_progress"}])

    def test_the_ledger_resumes_where_it_stopped_also_between_a_call_and_its_result(self):
        self.say(create("a", "First"))
        with open(self.transcript, "a") as f: f.write('{"type": "user", "mess')  # still being written
        self.assertEqual(self.advance(), [])
        with open(self.transcript, "a") as f: f.write('age": {"content": "hello"}}\n')
        self.say(created("a", 1))
        self.assertEqual([t["subject"] for t in self.advance()], ["First"])
        self.assertEqual([t["subject"] for t in self.advance()], ["First"], "reading again adds nothing")

    def test_a_task_of_a_subagent_is_not_of_the_session_and_a_broken_line_is_skipped(self):
        self.say(create("a", "Inside a subagent", isSidechain=True), created("a", 1))
        with open(self.transcript, "a") as f: f.write("TaskCreate not json\n")
        self.say(create("b", "Mine"), created("b", 1))
        self.assertEqual([t["subject"] for t in self.advance()], ["Mine"])

    def test_a_number_that_comes_again_starts_a_new_list(self):
        self.say(create("a", "Old one"), created("a", 1), create("b", "Old two"), created("b", 2), update(1, status="completed"))
        self.say(create("c", "New one"), created("c", 1))
        self.assertEqual(self.advance(), [{"id": "1", "subject": "New one", "status": "pending"}])

    def test_no_transcript_and_no_tasks_give_an_empty_list_and_no_section(self):
        self.assertEqual(self.advance(), [])
        source = {"nodes": [{"id": "session", "sections": [{"title": "Pedido", "items": []}]}]}
        tasks.put_section(source, [])
        self.assertEqual(source["nodes"][0]["sections"], [{"title": "Pedido", "items": []}])
        self.assertEqual(tasks.prompt_block([]), "")

    def test_the_section_shows_what_is_open_first_then_the_last_done_and_replaces_the_one_before(self):
        listed = [{"id": str(i), "subject": f"done {i}", "status": "completed"} for i in range(1, 8)]
        listed += [{"id": "8", "subject": "waiting", "status": "pending"}, {"id": "9", "subject": "x" * 300, "status": "in_progress"}]
        source = {"nodes": [{"id": "other"}, {"id": "session", "sections": [{"title": "Pedido", "items": ["a"]}, {"title": "Tareas (1 de 2 hechas)", "items": ["stale"]}]}]}
        tasks.put_section(source, listed)
        sections = source["nodes"][1]["sections"]
        self.assertEqual([s["title"] for s in sections], ["Pedido", "Tareas (7 de 9 hechas)"])
        items = sections[1]["items"]
        self.assertEqual(items[:2], ["En curso: " + "x" * 189 + "…", "waiting"])
        self.assertEqual(items[2:], [f"✓ done {i}" for i in (7, 6, 5, 4, 3)])
        self.assertTrue(all(len(i) <= 200 for i in items))
        tasks.put_section(source, [])
        self.assertEqual([s["title"] for s in source["nodes"][1]["sections"]], ["Pedido"])

    def test_many_open_tasks_are_cut_and_the_section_says_how_many_are_left_out(self):
        listed = [{"id": str(i), "subject": f"t{i}", "status": "pending"} for i in range(1, tasks.OPEN_SHOWN + 4)]
        source = {"nodes": [{"id": "session"}]}
        tasks.put_section(source, listed)
        items = source["nodes"][0]["sections"][0]["items"]
        self.assertEqual((len(items), items[-1]), (tasks.OPEN_SHOWN + 1, "… y 3 abiertas más"))

    def test_the_prompt_block_names_open_and_done_tasks_and_says_the_section_is_kept_by_code(self):
        block = tasks.prompt_block([{"id": "1", "subject": "Fix login", "status": "completed"}, {"id": "2", "subject": "Deploy", "status": "pending"}])
        self.assertIn("- done: Fix login", block)
        self.assertIn("- open: Deploy", block)
        self.assertIn("do not edit", block)


if __name__ == "__main__":
    unittest.main()
