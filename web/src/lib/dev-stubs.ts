import type { Overview } from "./overview";

/**
 * shortcut: stub Server home data for `vite dev` while `S/overview` (WD-API-REQ)
 * does not exist. Only `import.meta.env.DEV` builds call it, so production
 * bundles drop it. Delete this file once the route lands.
 */
export function devOverview(confed: string): Overview {
  const now = Date.now();
  const min = 60_000;
  const v = (x: number, y: number, name: string, player: string, alliance: string, population: number) => ({
    x,
    y,
    name,
    player,
    alliance,
    population,
    mapUrl: `https://ts31.x3.europe.travian.com/karte.php?x=${x}&y=${y}`,
    rallyUrl: `https://ts31.x3.europe.travian.com/build.php?id=39&eventType=1&tt=2&targetMapId=1&gid=16`,
  });
  const users = { requester: "400000000000000002", manager: "400000000000000003", admin: "400000000000000004" };
  const main = confed === "main";
  return {
    counts: { stack: main ? 7 : 2, defCalls: main ? 2 : 0, pushes: 1, scouts: main ? 2 : 0 },
    stack: [
      { id: 41, village: v(12, -34, "Hammer Hill", "Kestrel", "DRAMA", 812), needed: 20000, sent: 14600, requesterId: users.requester },
      { id: 44, village: v(-3, 57, "Northwatch", "Ivy", "DRAMA", 640), needed: 12000, sent: 3100, requesterId: users.manager },
      { id: 45, village: v(88, 2, "Eastgate", "Bram", "DRAMA", 1022), needed: 8000, sent: 8000, requesterId: users.admin },
      { id: 47, village: v(40, 40, "Saltmarsh", "Kestrel", "DRAMA", 455), needed: 15000, sent: 0, requesterId: users.requester },
      { id: 48, village: v(-71, -12, "Old Mill", "Rook", "DRAMA-2", 389), needed: 6000, sent: 1200, requesterId: users.manager },
    ].slice(0, main ? 5 : 2),
    defCalls: main
      ? [
          { id: 12, village: v(14, -30, "Fort Lark", "Ivy", "DRAMA", 701), landingAt: now + 42 * min + 9_000, needed: 30000, sent: 18250 },
          { id: 13, village: v(-5, 60, "Riverside", "Bram", "DRAMA", 534), landingAt: now + 3 * min + 40_000, needed: 10000, sent: 2400 },
        ]
      : [],
    pushes: [{ id: 6, village: v(2, 2, "Capital", "Rook", "DRAMA", 1430), needed: 2_000_000, sent: 1_250_000 }],
    scouts: main
      ? [
          { id: 3, village: v(101, -88, "Grey Keep", "Vex", "ENEMY", 990), note: "Check for catas", going: 2 },
          { id: 4, village: v(95, -80, "Ashford", "Vex", "ENEMY", 612), going: 0 },
        ]
      : [],
    myAccount: { name: "Kestrel", sitters: ["Ivy"] },
    timezone: "Europe/Vilnius",
    activity: [
      { id: 903, at: now - 2 * min, userId: users.requester, text: `<@${users.requester}> sent **2,400** troops to request #41`, state: "done", canUndo: true },
      { id: 902, at: now - 18 * min, userId: users.manager, text: `<@${users.manager}> called def at **Fort Lark** (14|-30)`, state: "done", canUndo: true },
      { id: 901, at: now - 64 * min, userId: users.admin, text: `<@${users.admin}> moved request #45 to position 3`, state: "undone", canUndo: false },
      { id: 900, at: now - 26 * 60 * min, userId: users.requester, text: `<@${users.requester}> requested **20,000** troops at **Hammer Hill**`, state: "expired", canUndo: false },
    ],
    mentions: {
      users: { [users.requester]: "requester", [users.manager]: "manager", [users.admin]: "admin" },
      roles: {},
      channels: {},
    },
  };
}
