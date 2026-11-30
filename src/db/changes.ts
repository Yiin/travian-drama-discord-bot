/** One write to a doc store: the table and the key that changed. */
export interface Change {
  table: string;
  key: string;
}

export type ChangeListener = (change: Change) => void;

const listeners = new Set<ChangeListener>();

/** Calls `listener` after every committed doc-store write. Returns the unsubscribe function. */
export function onChange(listener: ChangeListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Tells every listener about one committed write. A throwing listener is logged and never breaks the write. */
export function emitChange(change: Change): void {
  for (const listener of listeners) {
    try {
      listener(change);
    } catch (error) {
      console.error("[db] change listener failed:", error);
    }
  }
}
