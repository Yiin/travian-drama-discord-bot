import { writeFileSync } from "fs";
import { join } from "path";

/**
 * Writes a legacy JSON file into `data/` under the current cwd and runs the
 * start-up import, the same path an old data volume takes. Stores already on
 * SQLite see the data only after this import.
 */
export async function seedLegacyJson(file: string, doc: unknown): Promise<void> {
  writeFileSync(join(process.cwd(), "data", file), JSON.stringify(doc, null, 2));
  const { runMigrations } = await import("../../db/migrate");
  runMigrations();
}

/** A converted store as its legacy JSON document, read from the database. */
export async function exportLegacyJson(file: string): Promise<unknown> {
  const { LEGACY_STORES } = await import("../../db/legacy-json");
  const store = LEGACY_STORES.find((s) => s.file === file);
  if (!store) throw new Error(`${file} is not a converted store`);
  return store.exportLegacy();
}
