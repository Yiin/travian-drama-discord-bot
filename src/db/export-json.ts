import fs from "fs";
import path from "path";
import { closeDb, dataDir } from "./index";
import { LEGACY_STORES, type LegacyStore } from "./legacy-json";

/**
 * Writes every store back to its legacy JSON file in `data/`, for a rollback to
 * an image that still reads JSON. Refuses to run when any target file exists:
 * that file is newer than the database and the next start imports it.
 * Returns the files it wrote.
 */
export function exportJson(stores: LegacyStore[] = LEGACY_STORES): string[] {
  const dir = dataDir();
  const targets = stores.flatMap((store) =>
    store.exportFiles ? store.exportFiles() : [{ file: store.file, doc: store.exportLegacy() }]
  );
  const existing = targets.filter((t) => fs.existsSync(path.join(dir, t.file)));
  if (existing.length > 0) {
    throw new Error(
      `These files already exist and hold data the database does not have yet: ${existing
        .map((t) => `data/${t.file}`)
        .join(", ")}. Start the bot once to import them, or move them away.`
    );
  }
  const written: string[] = [];
  for (const { file, doc } of targets) {
    const target = path.join(dir, file);
    const temp = `${target}.tmp`;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(doc, null, 2));
    fs.renameSync(temp, target);
    written.push(file);
  }
  return written;
}

if (require.main === module) {
  try {
    for (const file of exportJson()) console.log(`Wrote data/${file}`);
    closeDb();
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
