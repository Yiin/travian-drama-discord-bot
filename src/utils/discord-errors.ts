import { RESTJSONErrorCodes } from "discord.js";

const MISSING_RESOURCE_CODES = new Set<number>([
  RESTJSONErrorCodes.UnknownChannel,
  RESTJSONErrorCodes.UnknownMessage,
]);

/** True when Discord reports that the target message (10008) or channel (10003) no longer exists. */
export function isDiscordMissingError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("code" in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return typeof code === "number" && MISSING_RESOURCE_CODES.has(code);
}
