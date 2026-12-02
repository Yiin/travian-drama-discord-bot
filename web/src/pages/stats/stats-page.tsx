import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { NativeSelect } from "@/components/ui/native-select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useScope } from "@/lib/scope";
import { useServerTimezone } from "@/lib/server-timezone";
import { StatsAdminActions } from "./admin-actions";
import { leaderboardQuery, worldsQuery } from "./api";
import { LeaderboardTab } from "./leaderboard-tab";
import { MemberTab } from "./member-tab";
import { PlayersTab } from "./players-tab";
import type { StatsSearch, StatsTab } from "./search";
import { sinceText } from "./shared";
import { VillagesTab } from "./villages-tab";

const TAB_LABELS: Record<StatsTab, string> = { leaderboard: "Leaderboard", member: "Member", villages: "Villages", players: "Players" };

/** Stats page: every `/stats` view as a tab, with its state in the URL. */
export function StatsPage({ search }: { search: StatsSearch }) {
  const scope = useScope()!;
  const navigate = useNavigate();
  const timeZone = useServerTimezone(scope);
  const { data: worlds } = useQuery(worldsQuery(scope.guild.id, scope.confed));
  const current = worlds?.find((w) => w.current);
  /** The picked past world, or undefined for the current one (the server's default). */
  const world = search.world && search.world !== current?.id ? search.world : undefined;
  const { data: board } = useQuery(leaderboardQuery(scope.guild.id, scope.confed, world));
  const tab = search.tab ?? "leaderboard";
  const confedName = scope.guild.confeds.find((c) => c.id === scope.confed)?.name ?? scope.guild.name;

  /** Moves to another view in the same world; links stay shareable because everything lives in the URL. */
  const go = (next: StatsSearch) => void navigate({ to: ".", search: { ...next, world } });

  return (
    <>
      <PageHeader
        title="Stats"
        description={
          <>
            Defense troops sent{scope.guild.confeds.length > 1 ? ` in ${confedName}` : ""}, {board ? sinceText(board.lastReset, timeZone) : "loading…"}.
          </>
        }
        actions={
          <>
            {worlds ? (
              <NativeSelect
                aria-label="Game world"
                className="max-sm:w-full sm:w-auto"
                value={world ?? current?.id ?? ""}
                onChange={(e) => {
                  const picked = worlds.find((w) => w.id === e.target.value);
                  void navigate({ to: ".", search: { tab: search.tab, world: picked && !picked.current ? picked.id : undefined } });
                }}
              >
                {worlds.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.current ? `${w.label} (current)` : w.label}
                  </option>
                ))}
              </NativeSelect>
            ) : null}
            {scope.hints?.isConfigAdmin && !world ? <StatsAdminActions scope={scope} confedName={confedName} /> : null}
          </>
        }
      />
      <Tabs value={tab} onValueChange={(t) => go({ tab: t as StatsTab })}>
        <TabsList className="mb-5 max-sm:w-full">
          {(Object.keys(TAB_LABELS) as StatsTab[]).map((t) => (
            <TabsTrigger key={t} value={t} className="max-sm:flex-1">
              {TAB_LABELS[t]}
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="leaderboard">
          <LeaderboardTab scope={scope} world={world} timeZone={timeZone} onMember={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="member">
          <MemberTab scope={scope} world={world} timeZone={timeZone} userId={search.user} onUser={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="villages">
          <VillagesTab scope={scope} world={world} village={search.village} onVillage={(village) => go({ tab: "villages", village })} onMember={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="players">
          <PlayersTab scope={scope} pastWorld={!!world} player={search.player} onPlayer={(player) => go({ tab: "players", player })} />
        </TabsContent>
      </Tabs>
    </>
  );
}
