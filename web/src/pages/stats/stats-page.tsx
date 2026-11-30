import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { PageHeader } from "@/components/page-header";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useScope } from "@/lib/scope";
import { useServerTimezone } from "@/lib/server-timezone";
import { StatsAdminActions } from "./admin-actions";
import { leaderboardQuery } from "./api";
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
  const { data: board } = useQuery(leaderboardQuery(scope.guild.id, scope.confed));
  const tab = search.tab ?? "leaderboard";
  const confedName = scope.guild.confeds.find((c) => c.id === scope.confed)?.name ?? scope.guild.name;

  /** Moves to another view; links stay shareable because everything lives in the URL. */
  const go = (next: StatsSearch) => void navigate({ to: ".", search: next });

  return (
    <>
      <PageHeader
        title="Stats"
        description={
          <>
            Defense troops sent{scope.guild.confeds.length > 1 ? ` in ${confedName}` : ""}, {board ? sinceText(board.lastReset, timeZone) : "loading…"}.
          </>
        }
        actions={scope.hints?.isConfigAdmin ? <StatsAdminActions scope={scope} confedName={confedName} /> : null}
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
          <LeaderboardTab scope={scope} timeZone={timeZone} onMember={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="member">
          <MemberTab scope={scope} timeZone={timeZone} userId={search.user} onUser={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="villages">
          <VillagesTab scope={scope} village={search.village} onVillage={(village) => go({ tab: "villages", village })} onMember={(user) => go({ tab: "member", user })} />
        </TabsContent>
        <TabsContent value="players">
          <PlayersTab scope={scope} player={search.player} onPlayer={(player) => go({ tab: "players", player })} />
        </TabsContent>
      </Tabs>
    </>
  );
}
