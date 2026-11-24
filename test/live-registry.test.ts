import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { readRegistry } from "../src/live-registry.ts";
import { createFixtures } from "./support.ts";

const fixtures = createFixtures();

afterEach(() => fixtures.removeTempDirs());

it("reads the registry into typed entries, skipping what is malformed, defaulting what is missing and ordering newest first, whatever the size", async () => {
  const dataDir = await fixtures.makeTempDir();
  const index = join(dataDir, "live", "index.json");
  expect(await readRegistry(dataDir), "no file, no entries").toEqual([]);

  await mkdir(join(dataDir, "live"), { recursive: true });
  await writeFile(index, "{ not json");
  expect(await readRegistry(dataDir), "a file that is not JSON").toEqual([]);
  for (const root of ["null", '"text"', "[1, 2]"]) {
    await writeFile(index, root);
    expect(await readRegistry(dataDir), `a root that is ${root}`).toEqual([]);
  }

  const many = Object.fromEntries(Array.from({ length: 45 }, (_, n) => [`bulk${n}`, { folder: `/maps/bulk${n}`, title: "Bulk", created: 100 + n, last_seen: 100 + n }]));
  await writeFile(
    index,
    JSON.stringify({
      ...many,
      full: {
        folder: "/maps/full", title: "Name · Topic", name: "Name", generated: "Topic", created: 1, last_seen: 500,
        spent: 1.5, runs: 3, done_seq: 7, runs_today: { day: "2026-11-24", n: 2 }, review: ["a", "b"],
      },
      bare: { folder: "/maps/bare", created: 600 },
      wrong: { folder: "/maps/wrong", title: "Wrong", created: 2, last_seen: 400, spent: "3", runs: null, runs_today: "today", review: "not a list" },
      numberFolder: { folder: 42, title: "No", created: 900, last_seen: 900 },
      emptyFolder: { folder: "", title: "No", created: 900, last_seen: 900 },
      nullEntry: null,
    }),
  );

  const entries = await readRegistry(dataDir);

  expect(entries).toHaveLength(48);
  expect(entries.slice(0, 3).map((entry) => entry.id), "bare has no last_seen, so created sorts it").toEqual(["bare", "full", "wrong"]);
  expect(entries[3]?.id).toBe("bulk44");
  expect(entries.at(-1)?.id).toBe("bulk0");
  expect(entries[1]).toEqual({
    id: "full", folder: "/maps/full", title: "Name · Topic", name: "Name", generated: "Topic", created: 1, lastSeen: 500,
    spent: 1.5, runs: 3, doneSeq: 7, runsToday: { day: "2026-11-24", n: 2 }, review: ["a", "b"],
  });
  expect(entries[0]).toEqual({
    id: "bare", folder: "/maps/bare", title: "", name: "", generated: "", created: 600, lastSeen: 600,
    spent: 0, runs: 0, doneSeq: 0, runsToday: { day: "", n: 0 }, review: [],
  });
  expect(entries[2]).toMatchObject({ id: "wrong", spent: 0, runs: 0, runsToday: { day: "", n: 0 }, review: [] });
});
