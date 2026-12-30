import { UserPlus } from "lucide-react";
import { useState } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { ErrorNotice } from "@/shared/ui/Notice";
import { Select } from "@/shared/ui/Select";
import { SegmentedControl } from "@/shared/ui/SegmentedControl";
import { Skeleton } from "@/shared/ui/Skeleton";
import { Switch } from "@/shared/ui/Switch";
import { AddMemberDialog } from "./AddMemberDialog";
import { useStoreMembers, useUpdateMember } from "./api/members";
import {
  costsOwnAccess,
  filterMembers,
  memberInitial,
  memberName,
  wouldRemoveLastOwner,
  type Member,
  type MemberChange,
  type MemberFilter,
  type MemberRole,
} from "./domain/members";

const ROLE_OPTIONS = [
  { value: "seller", label: "Seller" },
  { value: "owner", label: "Owner" },
] as const;

// Owner-only (the database enforces it: list_store_members / update_store_member refuse everyone else).
// Roles are the two the database has (owner, seller); "disabled" = the membership is switched off, history stays.
export function MembersSection({ userId }: { userId: string }) {
  const online = useOnline();
  const { archived } = useActiveStore();
  const list = useStoreMembers();
  const update = useUpdateMember(userId);
  const [filter, setFilter] = useState<MemberFilter>("all");
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; change: MemberChange } | null>(null);

  const apply = (id: string, change: MemberChange) =>
    update.mutate({ userId: id, change }, { onSettled: () => setConfirm(null) });
  const request = (m: Member, change: MemberChange) =>
    costsOwnAccess(m, userId, change) ? setConfirm({ id: m.user_id, change }) : apply(m.user_id, change);

  const members = list.data ?? [];
  const shown = filterMembers(members, filter);
  const count = (f: MemberFilter) => filterMembers(members, f).length;
  const locked = archived || !online || update.isPending;

  return (
    <section className="space-y-3 rounded-md border border-border/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">Members</h2>
          <p className="text-sm text-muted-foreground">
            Owners manage settings and members; sellers sell and manage stock.
            {archived && " The store is archived, so members can't be changed."}
          </p>
        </div>
        <Button onClick={() => setAdding(true)} disabled={archived || !online}>
          <UserPlus className="size-5" aria-hidden /> Add member
        </Button>
      </div>
      <SegmentedControl
        label="Filter members"
        value={filter}
        onChange={setFilter}
        options={[
          { value: "all", label: `All (${count("all")})` },
          { value: "active", label: `Active (${count("active")})` },
          { value: "disabled", label: `Disabled (${count("disabled")})` },
        ]}
      />
      {list.isPending && <Skeleton className="h-16 w-full" />}
      {list.isError && (
        <ErrorNotice message={catalogErrorMessage(list.error)} onRetry={() => list.refetch()} />
      )}
      {list.isSuccess && (
        <ul className="space-y-2">
          {shown.length === 0 && <li className="py-3 text-sm text-muted-foreground">No members here.</li>}
          {shown.map((m) => {
            const self = m.user_id === userId;
            const asking = confirm?.id === m.user_id ? confirm.change : null;
            const blocked = (c: MemberChange) => wouldRemoveLastOwner(members, m, c);
            const lastOwner = blocked({ active: false });
            return (
              <li
                key={m.user_id}
                className={`space-y-2 rounded-md border border-border/60 p-3 ${m.is_active ? "bg-card" : "bg-muted/50"}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-accent text-lg font-bold">
                      {memberInitial(m)}
                    </span>
                    <div className="min-w-0">
                      <p className="flex flex-wrap items-center gap-2 font-semibold">
                        {memberName(m)}
                        {self && <span className="text-xs font-medium text-muted-foreground">(you)</span>}
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-semibold ${m.is_active ? "bg-primary/15 text-primary" : "bg-destructive/15 text-destructive"}`}
                        >
                          {m.is_active ? "Active" : "Disabled"}
                        </span>
                        {!m.profile_active && (
                          <span className="rounded-full bg-destructive/15 px-2 py-0.5 text-xs font-semibold text-destructive">
                            Account disabled
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  {!asking && (
                    <div className="flex items-center gap-3" title={lastOwner ? "A store needs at least one active owner." : undefined}>
                      <Select
                        aria-label={`Role for ${memberName(m)}`}
                        className="w-32"
                        value={m.role}
                        disabled={locked || blocked({ role: "seller" })}
                        onChange={(v) => v !== m.role && request(m, { role: v as MemberRole })}
                        options={ROLE_OPTIONS}
                      />
                      <label className="flex items-center gap-1 text-sm font-medium">
                        <Switch
                          label={`${m.is_active ? "Disable" : "Enable"} ${memberName(m)}`}
                          checked={m.is_active}
                          disabled={locked || lastOwner}
                          onChange={(next) => request(m, { active: next })}
                        />
                        {m.is_active ? "Enabled" : "Disabled"}
                      </label>
                    </div>
                  )}
                </div>
                {asking && (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>This removes your own owner access to this store.</span>
                    <Button disabled={update.isPending} onClick={() => apply(m.user_id, asking)}>
                      Yes, continue
                    </Button>
                    <Button variant="secondary" onClick={() => setConfirm(null)}>
                      Cancel
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {update.isError && (
        <p role="alert" className="text-sm text-destructive">
          {catalogErrorMessage(update.error)}
        </p>
      )}
      <AddMemberDialog open={adding} onClose={() => setAdding(false)} />
    </section>
  );
}
