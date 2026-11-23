// Renders UML written as Mermaid (`*.mmd`) to inline-ready SVG (`*.svg`) for the `uml` field of a piece (skill/references/pieces.md).
// Usage:  PLAYWRIGHT_CORE=<playwright-core dir> MERMAID_JS=<mermaid/dist/mermaid.min.js> node tools/render-uml.ts <dir of .mmd> <out dir>
// An SVG that is newer than its source is left alone. The SVG carries no script and no external reference, so a piece page can embed it.
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";

interface Page {
  setContent(html: string): Promise<void>;
  addScriptTag(options: { path: string }): Promise<unknown>;
  evaluate<T>(fn: (arg: string) => Promise<T> | T, arg: string): Promise<T>;
}
interface Browser { newPage(): Promise<Page>; close(): Promise<void> }
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE ?? "playwright-core") as { chromium: { launch(): Promise<Browser> } };

const [src, out] = process.argv.slice(2);
const mermaidJs = process.env.MERMAID_JS;
if (!src || !out || !mermaidJs) { console.error("usage: MERMAID_JS=... node tools/render-uml.ts <dir of .mmd> <out dir>"); process.exit(2); }

await mkdir(out, { recursive: true });
const newer = async (a: string, b: string) => { try { return (await stat(a)).mtimeMs >= (await stat(b)).mtimeMs; } catch { return false; } };
const todo: string[] = [];
for (const f of (await readdir(src)).filter((f) => f.endsWith(".mmd")).sort()) if (!(await newer(join(out, f.replace(/\.mmd$/, ".svg")), join(src, f)))) todo.push(f);
if (!todo.length) { console.log("uml: nothing to render"); process.exit(0); }

const browser = await chromium.launch();
let failed = 0;
try {
  const page = await browser.newPage();
  await page.setContent("<!doctype html><body><div id='x'></div></body>");
  await page.addScriptTag({ path: mermaidJs });
  for (const f of todo) {
    const source = await readFile(join(src, f), "utf8");
    try {
      const svg = await page.evaluate(async (text: string) => {
        // @ts-expect-error mermaid is loaded by the script tag
        const m = window.mermaid;
        m.initialize({ startOnLoad: false, theme: "dark", securityLevel: "strict", fontFamily: "system-ui, sans-serif", themeVariables: { darkMode: true, background: "#10161c", primaryColor: "#1b2a38", primaryBorderColor: "#3d9bd6", primaryTextColor: "#eef1f4", lineColor: "#8a95a3", secondaryColor: "#241f33", tertiaryColor: "#10161c", noteBkgColor: "#3a2f12", noteTextColor: "#f0e2b8", noteBorderColor: "#a8791f" } });
        return (await m.render("d" + Math.random().toString(36).slice(2), text)).svg as string;
      }, source);
      if (/<script/i.test(svg)) throw new Error("the SVG holds a script");
      await writeFile(join(out, f.replace(/\.mmd$/, ".svg")), svg);
      console.log("uml:", f);
    } catch (e) { failed++; console.error("uml FAIL", f, (e as Error).message.split("\n")[0]); }
  }
} finally { await browser.close(); }
process.exit(failed ? 1 : 0);
