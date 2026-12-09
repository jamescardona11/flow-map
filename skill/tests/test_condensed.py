"""Condensed story: a domain story sketch of the map that the Flow Map app shows in its own tab (`condensed-story/`)."""
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"
sys.path.insert(0, str(SCRIPTS))

import flowmap  # noqa: E402

CLI = [sys.executable, str(SCRIPTS / "flowmap.py")]
FRAGMENT = '<figure data-domain-story><style>svg{width:100%}</style><svg viewBox="0 0 10 10"></svg><script>let step = 1;</script></figure>'
PAGE = "<!DOCTYPE html><html><head><title>A buyer pays</title></head><body>{}</body></html>"


class CondensedStoryTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.base = Path(self.tmp.name)
        self.root = self.base / "map"
        flowmap.init(self.root, title="Shop", platform="web")

    def write(self, name, content):
        path = self.base / name
        path.write_text(content)
        return path

    def condensed(self, file, *extra, root=None):
        return subprocess.run([*CLI, "condensed", str(root or self.root), "--file", str(file), *extra], capture_output=True, text=True)

    def stored(self, name):
        return (self.root / "condensed-story" / f"{name}.html").read_text()

    def test_condensed_wraps_a_fragment_in_a_page_with_the_title_and_stores_it_under_its_name(self):
        done = self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order", "--title", "A buyer orders a book")

        self.assertEqual((done.returncode, done.stderr), (0, ""))
        page = self.stored("one-order")
        self.assertTrue(page.startswith("<!DOCTYPE html>"))
        self.assertIn("<title>A buyer orders a book</title>", page)
        self.assertIn(FRAGMENT, page)

    def test_condensed_gives_the_page_of_a_fragment_the_light_and_dark_color_schemes_their_background_and_no_margin(self):
        self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order")

        page = self.stored("one-order")
        self.assertIn('<meta name="color-scheme" content="light dark">', page)
        self.assertIn("<style>body{margin:0;background:Canvas}</style>", page)

    def test_condensed_gives_a_fragment_without_a_title_its_name_in_words(self):
        self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order")

        self.assertIn("<title>one order</title>", self.stored("one-order"))

    def test_condensed_escapes_the_title_of_the_page(self):
        self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order", "--title", "<b>Orders</b> & pays")

        self.assertIn("<title>&lt;b&gt;Orders&lt;/b&gt; &amp; pays</title>", self.stored("one-order"))

    def test_condensed_keeps_an_apostrophe_of_the_title_as_it_is(self):
        self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order", "--title", "A buyer's order")

        self.assertIn("<title>A buyer's order</title>", self.stored("one-order"))

    def test_condensed_copies_a_whole_page_as_it_is(self):
        page = PAGE.format(FRAGMENT)
        self.condensed(self.write("story.html", page), "--name", "pays", "--title", "ignored for a page")

        self.assertEqual(self.stored("pays"), page)

    def test_condensed_replaces_the_story_of_the_same_name(self):
        self.condensed(self.write("first.html", FRAGMENT.replace("step = 1", "step = 'first'")), "--name", "one-order")
        self.condensed(self.write("second.html", FRAGMENT.replace("step = 1", "step = 'second'")), "--name", "one-order")

        page = self.stored("one-order")
        self.assertIn("'second'", page)
        self.assertNotIn("'first'", page)
        self.assertEqual([p.name for p in (self.root / "condensed-story").iterdir()], ["one-order.html"])

    def test_condensed_refuses_html_that_loads_an_external_file_and_writes_nothing(self):
        done = self.condensed(self.write("story.html", FRAGMENT + "<script src='https://cdn.example.com/x.js'></script>"), "--name", "one-order")

        self.assertEqual(done.returncode, 1)
        self.assertTrue(done.stderr.startswith("error:"), done.stderr)
        self.assertIn("https://cdn.example.com/x.js", done.stderr)
        self.assertFalse((self.root / "condensed-story").exists())

    def test_condensed_refuses_a_name_that_is_not_a_lowercase_slug_and_writes_nothing(self):
        story = self.write("story.html", FRAGMENT)
        for name in ["../escape", "One-Order", "one order", "", "-lead"]:
            with self.subTest(name):
                done = self.condensed(story, f"--name={name}")

                self.assertEqual(done.returncode, 1)
                self.assertTrue(done.stderr.startswith("error:"), done.stderr)
                self.assertIn("--name", done.stderr)
        self.assertFalse((self.root / "condensed-story").exists())

    def test_condensed_refuses_a_folder_that_is_not_a_map(self):
        done = self.condensed(self.write("story.html", FRAGMENT), "--name", "one-order", root=self.base / "nowhere")

        self.assertEqual(done.returncode, 1)
        self.assertIn("map.json", done.stderr)
        self.assertFalse((self.base / "nowhere").exists())


if __name__ == "__main__":
    unittest.main()
