import { useState } from "react";
import { useActiveStore } from "@/shared/lib/activeStore";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { useSetStoreActive } from "./api/useSetStoreActive";

/** Owner-only (the database enforces it too). Archiving makes the Store read-only; history stays. */
export function StoreArchive({ userId }: { userId: string }) {
  const { storeId, name, archived } = useActiveStore();
  const set = useSetStoreActive(userId, storeId);
  const [confirming, setConfirming] = useState(false);
  if (archived) return null;
  return (
    <section className="space-y-2 rounded-md border border-border/60 p-4">
      <h2 className="text-lg font-bold">Archive this store</h2>
      <p className="text-sm text-muted-foreground">
        {name} becomes read-only: no sales, stock changes or edits. Orders and
        history stay visible, and an owner can unarchive it.
      </p>
      {!confirming ? (
        <Button variant="secondary" onClick={() => setConfirming(true)}>
          Archive…
        </Button>
      ) : (
        <div className="flex gap-2">
          <Button
            disabled={set.isPending}
            onClick={() => set.mutate(false, { onSettled: () => setConfirming(false) })}
          >
            Yes, archive {name}
          </Button>
          <Button variant="secondary" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
        </div>
      )}
      {set.isError && (
        <p role="alert" className="text-sm text-destructive">
          {catalogErrorMessage(set.error)}
        </p>
      )}
    </section>
  );
}
