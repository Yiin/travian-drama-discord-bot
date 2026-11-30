import { Scope, scopeKey } from "../config/scope";

const tails = new Map<string, Promise<unknown>>();

/**
 * Run `fn` after every earlier call for the same scope has settled. Actions
 * await Discord between reading and writing a store, so two actions on one
 * scope must not interleave. Guild-wide actions pass the main scope
 * (`{ guildId }`). Never call this from inside an action: the inner call
 * would wait for the outer one forever.
 */
export function runInScope<T>(scope: Scope, fn: () => Promise<T> | T): Promise<T> {
  const key = scopeKey(scope);
  const run = (tails.get(key) ?? Promise.resolve()).then(fn);
  const tail = run.then(
    () => undefined,
    () => undefined
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return run;
}
