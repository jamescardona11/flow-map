"""Tests for the documents of the skill: its description and the files its main file routes to."""
import re
import unittest
from pathlib import Path

SKILL = Path(__file__).resolve().parent.parent
DESCRIPTION_LIMIT = 1024  # the longest description a skill may have


class SkillDocTest(unittest.TestCase):
    def test_the_description_fits_and_names_the_three_tasks_and_the_main_file_names_every_reference_and_only_real_ones(self):
        text = (SKILL / "SKILL.md").read_text(encoding="utf-8")
        description = re.search(r"^description: (.+)$", text, re.MULTILINE).group(1)
        self.assertLessEqual(len(description), DESCRIPTION_LIMIT)
        for task, words in (("understand a system or flow", "system"), ("capture the screens of an app", "screens"), ("follow a live session", "live session")):
            with self.subTest(task):
                self.assertIn(words, description.lower())

        named = set(re.findall(r"references/([\w-]+\.md)", text))
        on_disk = {path.name for path in (SKILL / "references").glob("*.md")}
        self.assertEqual(named - on_disk, set(), "SKILL.md names a file that does not exist")
        self.assertEqual(on_disk - named, set(), "a file under references/ is not named by SKILL.md")


if __name__ == "__main__":
    unittest.main()
