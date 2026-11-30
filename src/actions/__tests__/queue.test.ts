import { expect, it } from "vitest";
import { runInScope } from "../queue";

it("runs calls on one scope one after another and other scopes in parallel", async () => {
  const log: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const first = runInScope({ guildId: "g" }, async () => {
    log.push("a start");
    await gate;
    log.push("a end");
    throw new Error("boom");
  });
  const second = runInScope({ guildId: "g" }, () => log.push("b"));
  const other = runInScope({ guildId: "g", confedId: "c2" }, () => log.push("other"));
  await other;
  expect(log).toEqual(["a start", "other"]);
  release();
  await expect(first).rejects.toThrow("boom");
  await second;
  expect(log).toEqual(["a start", "other", "a end", "b"]);
});
