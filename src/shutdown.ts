export interface ShutdownDeps {
  stopSchedulers: () => void;
  stopWebServer: () => Promise<void>;
  destroyClient: () => Promise<void>;
  closeDb: () => void;
  exit?: (code: number) => void;
  /** Maximum time to wait for each async teardown step before moving on. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 3_000;

async function runStep(work: () => Promise<unknown> | unknown, timeoutMs: number, label: string): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      Promise.resolve().then(work),
      new Promise<void>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
        timer.unref();
      }),
    ]);
  } catch (error) {
    console.error(`[shutdown] ${label} failed:`, error);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Returns a signal handler that cleanly shuts down schedulers, web server,
 * Discord client, and SQLite database (checkpointing WAL), then exits 0.
 * A second signal while shutdown is already running exits immediately.
 */
export function createShutdownHandler(deps: ShutdownDeps): (signal: NodeJS.Signals) => Promise<void> {
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let shuttingDown = false;

  return function handleSignal(signal: NodeJS.Signals): Promise<void> {
    if (shuttingDown) {
      console.warn(`[shutdown] Received second signal (${signal}), forcing exit.`);
      exit(1);
      return Promise.resolve();
    }
    shuttingDown = true;
    console.log(`[shutdown] Received ${signal}, shutting down...`);

    return (async () => {
      try {
        deps.stopSchedulers();
      } catch (error) {
        console.error("[shutdown] stopSchedulers failed:", error);
      }
      await runStep(deps.stopWebServer, timeoutMs, "stopWebServer");
      await runStep(deps.destroyClient, timeoutMs, "destroyClient");
      try {
        deps.closeDb();
      } catch (error) {
        console.error("[shutdown] closeDb failed:", error);
      }
      exit(0);
    })();
  };
}

/** Registers SIGTERM and SIGINT handlers on `proc` (defaults to `process`). Returns a cleanup function. */
export function installShutdownHandlers(
  deps: ShutdownDeps,
  proc: Pick<NodeJS.Process, "on" | "off"> = process
): () => void {
  const handler = createShutdownHandler(deps);
  const onSigterm = () => void handler("SIGTERM");
  const onSigint = () => void handler("SIGINT");
  proc.on("SIGTERM", onSigterm);
  proc.on("SIGINT", onSigint);
  return () => {
    proc.off("SIGTERM", onSigterm);
    proc.off("SIGINT", onSigint);
  };
}
