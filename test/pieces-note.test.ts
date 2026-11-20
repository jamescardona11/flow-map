import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { piecesNote } from "../src/pieces-note.ts";

test("a request for a map of pieces says which file to edit and how to build; a map of screens gets nothing", async () => {
  const folder = await mkdtemp(join(tmpdir(), "pieces-note-"));
  expect(await piecesNote(folder)).toBe("");

  await writeFile(join(folder, "pieces.json"), "{}");
  const note = await piecesNote(folder);
  expect(note).toContain("edit that file, never `map.json`");
  expect(note).toContain(`flowmap.py pieces '${folder}'`);
});
