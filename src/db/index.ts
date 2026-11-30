import fs from "fs";
import path from "path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { emitChange, type Change } from "./changes";
import { applySchema } from "./schema";

let handle: DatabaseSync | undefined;

/** `data/` under the current working directory, resolved on each call so tests can `chdir`. */
export function dataDir(): string {
  return path.join(process.cwd(), "data");
}

export function dbPath(): string {
  return path.join(dataDir(), "drama.sqlite");
}

/** The open database. Opens `data/drama.sqlite` on first use and brings its schema up to date. */
export function db(): DatabaseSync {
  if (!handle) {
    fs.mkdirSync(dataDir(), { recursive: true });
    const opened = new DatabaseSync(dbPath());
    try {
      opened.exec(
        "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;"
      );
      applySchema(opened);
    } catch (error) {
      opened.close();
      throw error;
    }
    handle = opened;
  }
  return handle;
}

/** Checkpoints the WAL and closes the database. The next `db()` call opens it again. */
export function closeDb(): void {
  const current = handle;
  handle = undefined;
  if (!current) return;
  try {
    current.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  } catch {
    // Best-effort checkpoint; still close the handle cleanly.
  } finally {
    current.close();
  }
}

let depth = 0;
let pending: Change[] = [];

function changed(change: Change): void {
  if (depth > 0) pending.push(change);
  else emitChange(change);
}

/**
 * Runs `fn` in one transaction. Nested calls become savepoints. Change events
 * go out after the outermost commit and are dropped on rollback.
 */
export function transaction<T>(fn: () => T): T {
  const database = db();
  const savepoint = `sp${depth}`;
  const mark = pending.length;
  database.exec(`SAVEPOINT ${savepoint}`);
  depth++;
  let result: T;
  try {
    result = fn();
    if (result instanceof Promise) {
      result.catch(() => {});
      throw new Error("transaction() needs a synchronous function; an await would let other writes in.");
    }
  } catch (error) {
    depth--;
    pending.length = mark;
    database.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`);
    throw error;
  }
  depth--;
  database.exec(`RELEASE ${savepoint}`);
  if (depth === 0) {
    const out = pending;
    pending = [];
    for (const change of out) emitChange(change);
  }
  return result;
}

export interface DocStore<T> {
  get(key: string): T | undefined;
  /** Every row, in insertion order. */
  getAll(): Map<string, T>;
  put(key: string, value: T): void;
  delete(key: string): void;
  /** Reads, applies `fn` and writes the result in one transaction. */
  update(key: string, fn: (current: T | undefined) => T): T;
  /** Deletes every row. Used by the legacy import. */
  clear(): void;
}

export interface DocStoreOptions<T> {
  /** Extra indexed columns the table has besides the key, filled from the value on every put. */
  columns?: (value: T) => Record<string, SQLInputValue>;
}

const IDENTIFIER = /^[a-z_]+$/;

/** Typed access to one document table (design D3): one JSON document per key. */
export function docStore<T>(table: string, keyColumn: string, options: DocStoreOptions<T> = {}): DocStore<T> {
  if (!IDENTIFIER.test(table) || !IDENTIFIER.test(keyColumn)) {
    throw new Error(`Invalid table or column name: ${table}.${keyColumn}`);
  }

  function put(key: string, value: T): void {
    const extra = options.columns?.(value) ?? {};
    const extraNames = Object.keys(extra);
    for (const name of extraNames) {
      if (!IDENTIFIER.test(name)) throw new Error(`Invalid column name: ${table}.${name}`);
    }
    const names = [keyColumn, ...extraNames, "data", "updated_at"];
    const updates = names.slice(1).map((name) => `${name} = excluded.${name}`);
    db()
      .prepare(
        `INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})
         ON CONFLICT(${keyColumn}) DO UPDATE SET ${updates.join(", ")}`
      )
      .run(key, ...extraNames.map((name) => extra[name]), JSON.stringify(value), Date.now());
    changed({ table, key });
  }

  function get(key: string): T | undefined {
    const row = db().prepare(`SELECT data FROM ${table} WHERE ${keyColumn} = ?`).get(key) as
      | { data: string }
      | undefined;
    return row ? (JSON.parse(row.data) as T) : undefined;
  }

  return {
    get,
    put,
    getAll() {
      const rows = db().prepare(`SELECT ${keyColumn} AS key, data FROM ${table} ORDER BY rowid`).all() as {
        key: string;
        data: string;
      }[];
      return new Map(rows.map((row) => [row.key, JSON.parse(row.data) as T]));
    },
    delete(key) {
      db().prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`).run(key);
      changed({ table, key });
    },
    update(key, fn) {
      return transaction(() => {
        const next = fn(get(key));
        put(key, next);
        return next;
      });
    },
    clear() {
      db().prepare(`DELETE FROM ${table}`).run();
    },
  };
}
