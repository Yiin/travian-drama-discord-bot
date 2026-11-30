import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useAction, setLinkAccountOpen, useLinkAccountOpen } from "@/lib/actions";
import { apiSend, guildPath } from "@/lib/api";
import { useScope } from "@/lib/scope";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter } from "./ui/dialog";
import { Input, Label } from "./ui/input";

/** Links the viewer's Discord account to an in-game account (`PUT G/accounts/link`), the "Link account" fix. */
export function LinkAccountDialog() {
  const open = useLinkAccountOpen();
  const scope = useScope();
  const run = useAction();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  if (!scope) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const result = await run(() => apiSend("PUT", `${guildPath(scope.guild.id)}/accounts/link`, { name: name.trim() }));
    setBusy(false);
    if (result?.ok) {
      setName("");
      setLinkAccountOpen(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={setLinkAccountOpen}>
      <DialogContent title="Link your account" description="Tell the bot which Travian account you play, so it can credit what you send.">
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid gap-1.5">
            <Label htmlFor="link-account-name">In-game account name</Label>
            <Input id="link-account-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" autoFocus required maxLength={64} />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setLinkAccountOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !name.trim()}>
              {busy ? <Loader2 className="animate-spin" /> : null} Link account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
