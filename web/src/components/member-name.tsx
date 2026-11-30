import { cn } from "@/lib/utils";
import { Avatar } from "./ui/avatar";

/** What the API sends about a member it could resolve (`users` maps in stats and accounts). */
export interface MemberSummary {
  username: string;
  displayName: string;
  avatarUrl: string | null;
}

/** Avatar and display name; a member who left the server shows as "Former member". */
export function MemberName({ member, account, className }: { member?: MemberSummary | null; account?: string | null; className?: string }) {
  const name = member?.displayName ?? "Former member";
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-2", className)}>
      <Avatar src={member?.avatarUrl} name={name} className="size-6 text-[10px]" />
      <span className="min-w-0 truncate">
        <span className={cn(!member && "text-muted-foreground")}>{name}</span>
        {account ? <span className="text-muted-foreground"> · {account}</span> : null}
      </span>
    </span>
  );
}
