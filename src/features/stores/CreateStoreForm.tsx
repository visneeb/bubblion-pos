import { Store } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { useOnline } from "@/shared/hooks/useOnline";
import { catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { useCreateStore } from "./api/useCreateStore";
import { parseStoreName } from "./domain/stores";

// Any signed-in active account can open a store and becomes its first Owner (the database decides; see create_store).
export function CreateStoreForm({
  userId,
  onCreated,
  cancel,
  note,
}: {
  userId: string;
  /** Called with the new store id after my_stores() has been refreshed. */
  onCreated?: (storeId: string) => void;
  cancel?: ReactNode;
  note?: ReactNode;
}) {
  const online = useOnline();
  const create = useCreateStore(userId);
  const [name, setName] = useState("");
  const parsed = parseStoreName(name);
  const done = create.isSuccess;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (parsed.ok) create.mutate(parsed.value, { onSuccess: (id) => onCreated?.(id) });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-md border border-border/60 p-4 text-left">
      <Field label="Store name" error={create.isError ? catalogErrorMessage(create.error) : undefined}>
        <Input
          required
          maxLength={80}
          value={name}
          disabled={create.isPending || done}
          onChange={(e) => {
            setName(e.target.value);
            create.reset();
          }}
        />
      </Field>
      <div className="flex items-center gap-3 rounded-md bg-accent/50 p-3" aria-label="Store preview">
        <span className="grid size-11 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
          <Store className="size-6" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate font-semibold">{parsed.ok ? parsed.value : "Untitled store"}</p>
          <p className="text-xs text-muted-foreground">
            You will be its owner. Add sellers and set up the PromptPay QR in Settings afterwards.
          </p>
        </div>
      </div>
      {note}
      {!online && <p className="text-sm text-muted-foreground">You are offline. Connect to create a store.</p>}
      <div className="flex justify-end gap-2">
        {cancel}
        <Button type="submit" disabled={!online || !parsed.ok || create.isPending || done}>
          Create store
        </Button>
      </div>
    </form>
  );
}
