import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { LinkButton } from "@/shared/ui/LinkButton";
import { CreateStoreForm } from "./CreateStoreForm";
import { SWITCH_BLOCKED_MESSAGE } from "./domain/stores";
import { useStoreSwitcher } from "./switcherContext";

export function CreateStorePage({ userId }: { userId: string }) {
  const navigate = useNavigate();
  const sw = useStoreSwitcher();
  const [created, setCreated] = useState<string | null>(null);

  // Switch to the new store as soon as the gate lists it (select needs the refreshed list).
  const listed = created !== null && !!sw?.stores.some((s) => s.store_id === created);
  const select = sw?.select;
  useEffect(() => {
    if (listed && created && select?.(created)) navigate("/", { replace: true });
  }, [listed, created, select, navigate]);

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Create store</h1>
        <p className="text-sm text-muted-foreground">Set up a new booth, pop-up or studio catalog.</p>
      </div>
      <CreateStoreForm
        userId={userId}
        onCreated={setCreated}
        cancel={
          <LinkButton variant="secondary" to="/">
            Cancel
          </LinkButton>
        }
        note={
          listed && sw?.blocked ? (
            <p role="status" className="text-sm text-muted-foreground">
              Store created. {SWITCH_BLOCKED_MESSAGE} Then pick it from the store menu.
            </p>
          ) : null
        }
      />
    </div>
  );
}
