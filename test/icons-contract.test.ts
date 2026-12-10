import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");

// The icons a piece may name are written twice on purpose (ADR 0001: the app and the skill share no code, only the contract): the skill checks the name, the app draws it.
describe("the icons a piece may name", () => {
  it("are the same in the skill that checks them and in the page that draws them", async () => {
    const skill = await readFile(join(root, "skill", "scripts", "pieces.py"), "utf8");
    const page = await readFile(join(root, "src", "viewer", "piece-face.html"), "utf8");
    const checked = [...skill.match(/^ICONS = \(([^)]*)\)/m)![1]!.matchAll(/"(\w+)"/g)].map((m) => m[1]).sort();
    const drawn = [...page.match(/const ICON_PATHS = \{([\s\S]*?)\n\};/)![1]!.matchAll(/^  (\w+): '/gm)].map((m) => m[1]).sort();

    expect(checked.length).toBeGreaterThan(20);
    expect(drawn).toEqual(checked);
  });
});
