/**
 * Writes the command reference for the web Help page to
 * `web/src/generated/help.json`, from the same registry `/help` uses.
 * Run `npm run web:help` after changing a command; a test fails while the file is stale.
 */
import fs from "fs";
import path from "path";
import { commands } from "../commands";
import { helpReference } from "../services/help";

export const HELP_JSON = path.resolve(__dirname, "../../web/src/generated/help.json");

export function helpJson(): string {
  return JSON.stringify(helpReference(commands), null, 2) + "\n";
}

if (require.main === module) {
  fs.mkdirSync(path.dirname(HELP_JSON), { recursive: true });
  fs.writeFileSync(HELP_JSON, helpJson());
  console.log(`Wrote ${path.relative(process.cwd(), HELP_JSON)}`);
}
