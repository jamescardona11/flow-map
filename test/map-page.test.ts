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

it("lists each condensed story of the map folder with the title of its page, sorted by file name", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());
  await mkdir(join(folder, "condensed-story"));
  await writeFile(join(folder, "condensed-story", "b-pay.html"), "<!DOCTYPE html><html><head><title>A buyer pays</title></head><body></body></html>");
  await writeFile(join(folder, "condensed-story", "a-order.html"), "<figure data-domain-story></figure>");
  await writeFile(join(folder, "condensed-story", "notes.txt"), "not a story");

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.condensed).toEqual([
    { file: "condensed-story/a-order.html", title: "a order" },
    { file: "condensed-story/b-pay.html", title: "A buyer pays" },
  ]);
});

it("reads the title of a condensed story with its character references decoded", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());
  await mkdir(join(folder, "condensed-story"));
  await writeFile(join(folder, "condensed-story", "order.html"), "<title>A buyer&#x27;s order &amp; pay &lt;now&gt; &quot;fast&quot; &#233;</title>");

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.condensed[0].title).toBe('A buyer\'s order & pay <now> "fast" é');
});

it("keeps a character reference out of the Unicode range as it is in the title of a condensed story", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());
  await mkdir(join(folder, "condensed-story"));
  await writeFile(join(folder, "condensed-story", "order.html"), "<title>Order &#99999999;</title>");

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.condensed[0].title).toBe("Order &#99999999;");
});

it("lists no condensed story for a map folder without condensed-story/", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());

  const html = await buildMapPage(folder);

  const data = JSON.parse(html.match(/const DATA = (\{.*?\});/s)![1]!);
  expect(data.condensed).toEqual([]);
});

it("adds the condensed story reader to the viewer page", async () => {
  const folder = await fixtures.buildMapFolder(checkoutMap());

  const html = await buildMapPage(folder);

  expect(html).toContain('id="condensed"');
});
