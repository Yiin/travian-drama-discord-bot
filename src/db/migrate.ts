import fs from "fs";
import path from "path";
import { isDeepStrictEqual } from "util";
import { dataDir, db, transaction } from "./index";
import { LEGACY_STORES, type LegacyStore } from "./legacy-json";

export interface ImportedFile {
  file: string;
  table: string;
  rows: number;
}

export interface MigrationResult {
  /** Set when legacy files were found: where the copies and the pre-import database went. */
  backupDir?: string;
  imported: ImportedFile[];
}

/**
 * Brings `data/drama.sqlite` up to date. Runs on every start before the bot logs in.
 *
 * A legacy JSON file in its old place is the newest truth: only the old image
 * writes there. Each one found is backed up with the database, imported,
 * checked by exporting it back, and then moved into the backup directory. Any
 * parse error or mismatch throws with every file still in place and the
 * database unchanged.
 */
export function runMigrations(stores: LegacyStore[] = LEGACY_STORES, now = new Date()): MigrationResult {
  const database = db();
  const dir = dataDir();
  const found: LegacyStore[] = [];
  for (const store of stores) {
    if (store.discoverFiles) found.push(...store.discoverFiles(dir));
    else if (fs.existsSync(path.join(dir, store.file))) found.push(store);
  }
  if (found.length === 0) return { imported: [] };

  const backupDir = path.join(dir, "backups", `pre-sqlite-${now.toISOString().replace(/[:.]/g, "-")}`);
  fs.mkdirSync(backupDir, { recursive: true });
  for (const store of found) {
    const target = path.join(backupDir, store.file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(dir, store.file), target);
  }
  database.prepare("VACUUM INTO ?").run(path.join(backupDir, "drama.sqlite"));

  const fail = (reason: string): never => {
    throw new Error(`[db] Import aborted, nothing changed and every file is still in data/. ${reason} Backup: ${backupDir}`);
  };

  const docs = found.map((store) => {
    try {
      return { store, doc: store.readLegacy(path.join(dir, store.file)) };
    } catch (error) {
      return fail(`${(error as Error).message}.`);
    }
  });

  const imported: ImportedFile[] = transaction(() => {
    const result = docs.map(({ store, doc }) => {
      store.importLegacy(doc);
      const exported = store.exportLegacy();
      if (!isDeepStrictEqual(exported, doc)) fail(`${store.file} did not read back equal from ${store.table}.`);
      return {
        file: store.file,
        table: store.table,
        rows: store.countRows ? store.countRows(exported) : Object.keys(exported as object).length,
      };
    });
    const logRow = database.prepare("SELECT value FROM meta WHERE key = 'import_log'").get() as
      | { value: string }
      | undefined;
    const log = logRow ? (JSON.parse(logRow.value) as unknown[]) : [];
    log.push({ at: now.toISOString(), backupDir: path.relative(dir, backupDir), files: result });
    database
      .prepare(
        "INSERT INTO meta (key, value) VALUES ('import_log', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      )
      .run(JSON.stringify(log));
    return result;
  });

  for (const store of found) fs.renameSync(path.join(dir, store.file), path.join(backupDir, store.file));

  for (const file of imported) console.log(`[db] Imported data/${file.file} into ${file.table} (${file.rows} rows).`);
  console.log(`[db] Moved the imported files to ${backupDir}.`);
  return { backupDir, imported };
}
