import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { buildMapPage } from "../src/map-page.ts";
import { checkoutMap } from "./map-fixtures.ts";
import { createFixtures } from "./support.ts";

const fixtures = createFixtures();

afterEach(() => fixtures.removeTempDirs());

it("embeds the map folder's absolute real path in the viewer data as DATA.folder", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());  // under the macOS temp dir, which is a symlink

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.folder).toBe(await realpath(folder));
  expect(data.title).toBe("Checkout flow");
});

it("embeds the captured tree text of a screen so the viewer search finds a word that is only there", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());
  await mkdir(join(folder, "trees"));
  await writeFile(join(folder, "trees", "a2-detail.txt"), 'Button "Zanzibar-Voucher" (10, 20, 100, 40)\n');

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.search["a2-detail"] ?? "").toContain("zanzibar-voucher");
  expect(data.search["a1-home"] ?? "").not.toContain("zanzibar-voucher");
});
