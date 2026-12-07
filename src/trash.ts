import { cp, mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "");

/**
 * Takes a map folder out of its place without deleting it: it goes to `<dataDir>/trash/<time>-<name>`, and `<that name>.json` next to it says where it
 * came from and what it was called, so a person can put it back. A folder on another volume is copied and then removed. Answers the new folder.
 */
export async function moveToTrash(dataDir: string, folder: string, title: string, now = new Date()): Promise<string> {
  const trash = join(dataDir, "trash");
  await mkdir(trash, { recursive: true });
  const name = `${stamp(now)}-${basename(folder)}`;
  const target = join(trash, name);
  try {
    await rename(folder, target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await cp(folder, target, { recursive: true, errorOnExist: true });
    await rm(folder, { recursive: true });
  }
  await stat(target);
  await writeFile(join(trash, `${name}.json`), JSON.stringify({ from: folder, title, deletedAt: now.toISOString() }, null, 1));
  return target;
}
