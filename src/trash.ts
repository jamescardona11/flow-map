import { cp, mkdir, rename, rm } from "node:fs/promises";
import { basename, join } from "node:path";
import { writeFileAtomic } from "./fs-util.ts";

/**
 * Takes a map folder out of its place without deleting it: it goes to `<dataDir>/trash/<time>-<name>`, and `<that name>.json` next to it says where it
 * came from and what it was called, so a person can put it back. A folder on another volume is copied and then removed.
 */
export async function moveToTrash(dataDir: string, folder: string, title: string): Promise<void> {
  const trash = join(dataDir, "trash");
  const now = new Date();
  const name = `${now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "")}-${basename(folder)}`;
  await mkdir(trash, { recursive: true });
  try {
    await rename(folder, join(trash, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await cp(folder, join(trash, name), { recursive: true, errorOnExist: true });
    await rm(folder, { recursive: true });
  }
  await writeFileAtomic(join(trash, `${name}.json`), JSON.stringify({ from: folder, title, deletedAt: now.toISOString() }, null, 1));
}
