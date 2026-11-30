import { DiscordAPIError, RESTJSONErrorCodes } from "discord.js";
import { describe, expect, it, vi } from "vitest";
import { DiscordMemberDirectory } from "../directory";
import { createDevClient, DEV } from "../dev-fixtures";

function unknownMember() {
  return new DiscordAPIError(
    { code: RESTJSONErrorCodes.UnknownMember, message: "Unknown Member" },
    RESTJSONErrorCodes.UnknownMember,
    404,
    "GET",
    "/guilds/x/members/y",
    {}
  );
}

describe("DiscordMemberDirectory", () => {
  it("caches members and non-members for 60 s and retries other errors", async () => {
    const client = createDevClient();
    const fetch = vi.fn();
    client.guilds.cache.get(DEV.guild)!.members.fetch = fetch as never;
    let now = 0;
    const directory = new DiscordMemberDirectory(client, () => now);

    fetch.mockRejectedValueOnce(unknownMember());
    expect(await directory.member(DEV.guild, DEV.users.plain)).toBeNull();
    expect(await directory.member(DEV.guild, DEV.users.plain)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);

    now = 60_001;
    fetch.mockRejectedValueOnce(new Error("network down"));
    await expect(directory.member(DEV.guild, DEV.users.plain)).rejects.toThrow("network down");
    fetch.mockRejectedValueOnce(unknownMember());
    expect(await directory.member(DEV.guild, DEV.users.plain)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);

    expect(await directory.member("123", DEV.users.plain)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
