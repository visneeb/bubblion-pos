import { useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { ActiveStoreProvider, type ActiveStore } from "@/shared/lib/activeStore";
import { AppHeader } from "@/shared/ui/AppHeader";
import { Button } from "@/shared/ui/Button";
import { useMyStores } from "./api/useMyStores";
import { useSetStoreActive } from "./api/useSetStoreActive";
import {
  decideSwitch,
  holdDuringSale,
  type MyStore,
  resolveActiveStore,
  toActiveStore,
} from "./domain/stores";
import { readStorePreference, writeStorePreference } from "./storePreference";

import { CreateStoreForm } from "./CreateStoreForm";
import { SwitcherContext, type Switcher } from "./switcherContext";

function Screen({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col gap-6 p-4 sm:p-6">
      <AppHeader />
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 pb-8">
        {children}
      </main>
    </div>
  );
}

function Card({
  title,
  body,
  children,
}: {
  title: string;
  body?: string;
  children?: ReactNode;
}) {
  return (
    <div className="shadow-ambient space-y-4 rounded-lg border border-border/40 bg-card p-6 text-center">
      <h2 className="text-2xl font-bold">{title}</h2>
      {body && <p className="text-muted-foreground">{body}</p>}
      <div className="flex flex-col gap-3">{children}</div>
    </div>
  );
}

// Shown in place of the normal screens' write actions (the page body is also disabled): separate from the revoked banner.
function ArchivedBanner({ userId, active }: { userId: string; active: ActiveStore }) {
  const unarchive = useSetStoreActive(userId, active.storeId);
  return (
    <div
      role="status"
      className="sticky top-0 z-40 flex flex-wrap items-center justify-center gap-3 bg-warning-container px-4 py-2 text-sm font-medium text-warning-container-foreground"
    >
      <span>
        {active.name} is archived: history is read-only, and sales and changes
        are switched off.
        {active.role === "owner" ? "" : " An owner can unarchive it."}
      </span>
      {active.role === "owner" && (
        <Button
          variant="secondary"
          disabled={unarchive.isPending}
          onClick={() => unarchive.mutate(true)}
        >
          Unarchive
        </Button>
      )}
    </div>
  );
}

// Nothing below this gate renders without a Store the database itself listed for this user (my_stores()).
// UX and cache scoping only: every RPC and table policy re-checks membership in the database.
export function StoreGate({
  userId,
  switchBlocked,
  switchAccount,
  children,
}: {
  userId: string;
  /** True while a sale is being sent, unconfirmed or awaiting the customer's QR payment. */
  switchBlocked: boolean;
  /** Offered when this account cannot continue (no Store). */
  switchAccount: ReactNode;
  children: ReactNode;
}) {
  const qc = useQueryClient();
  const query = useMyStores(userId);
  const [picked, setPicked] = useState<string | null>(() =>
    readStorePreference(userId),
  );
  const stores = query.data;
  // The Store last rendered below the gate. Kept so a sale in progress is not moved if the membership disappears.
  const [shown, setShown] = useState<MyStore | null>(null);
  const resolved = stores ? resolveActiveStore(stores, picked) : null;
  const held = stores
    ? holdDuringSale(stores, resolved, shown, switchBlocked)
    : { store: null, revoked: false };
  const current = held.store;
  const revoked = held.revoked;
  const currentId = current?.store_id ?? null;
  if (stores && currentId !== (shown?.store_id ?? null)) setShown(current);

  const select = useCallback(
    (storeId: string) => {
      const decision = decideSwitch(
        stores ?? [],
        currentId,
        storeId,
        switchBlocked,
      );
      if (decision === "blocked" || decision === "unknown_store") return false;
      if (decision === "same") return true;
      // Drop the previous Store's cached data so it cannot show up (or sit in memory) under the new one.
      if (currentId)
        qc.removeQueries({
          predicate: (q) =>
            q.queryKey.some(
              (k) => typeof k === "string" && k.includes(currentId),
            ),
        });
      writeStorePreference(userId, storeId);
      setPicked(storeId);
      return true;
    },
    [switchBlocked, stores, currentId, qc, userId],
  );

  const active = useMemo(
    () => (current && stores ? toActiveStore(current, stores.length) : null),
    [current, stores],
  );
  const switcher = useMemo<Switcher | null>(
    () =>
      active && stores
        ? { stores, active, select, blocked: switchBlocked }
        : null,
    [active, stores, select, switchBlocked],
  );

  if (query.isPending)
    return (
      <Screen>
        <p
          role="status"
          className="flex items-center justify-center gap-2 text-muted-foreground"
        >
          <Loader2 className="size-5 animate-spin" aria-hidden /> Loading your
          stores…
        </p>
      </Screen>
    );
  if (query.isError || !stores)
    return (
      <Screen>
        <Card
          title="Could not load your stores"
          body="Check the connection and try again."
        >
          <Button onClick={() => void query.refetch()}>Try again</Button>
          {switchAccount}
        </Card>
      </Screen>
    );
  if (stores.length === 0)
    return (
      <Screen>
        <Card
          title="No store access"
          body="This account is not a member of any store yet. Ask an owner to add you, or create your own."
        >
          <CreateStoreForm userId={userId} />
          {switchAccount}
        </Card>
      </Screen>
    );
  if (!active || !switcher)
    return (
      <Screen>
        <Card
          title="Choose a store"
          body="You can switch later from the account menu."
        >
          {stores.map((s) => (
            <Button
              key={s.store_id}
              variant="secondary"
              onClick={() => select(s.store_id)}
            >
              {s.name}
            </Button>
          ))}
        </Card>
      </Screen>
    );
  return (
    <SwitcherContext.Provider value={switcher}>
      {/* Keyed by Store: every screen below remounts on a switch, so no component state survives into the other Store. */}
      <ActiveStoreProvider key={active.storeId} value={active}>
        {revoked && (
          <div
            role="alert"
            className="sticky top-0 z-50 flex flex-wrap items-center justify-center gap-3 bg-destructive px-4 py-2 text-sm text-destructive-foreground"
          >
            <span>
              Your access to {active.name} was removed. Finish or cancel this
              sale; the store will refuse any further changes.
            </span>
            {switchAccount}
          </div>
        )}
        {active.archived && <ArchivedBanner userId={userId} active={active} />}
        {children}
      </ActiveStoreProvider>
    </SwitcherContext.Provider>
  );
}
