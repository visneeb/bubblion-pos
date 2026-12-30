import { useEffect, useState, type FormEvent } from "react";
import { catalogErrorCode, catalogErrorMessage } from "@/shared/lib/catalogError";
import { Button } from "@/shared/ui/Button";
import { Dialog } from "@/shared/ui/Dialog";
import { Field } from "@/shared/ui/Field";
import { Input } from "@/shared/ui/Input";
import { Select } from "@/shared/ui/Select";
import { SUGGEST_MIN, useAddMember, useEmailSuggestions } from "./api/members";
import type { MemberRole } from "./domain/members";

const ROLE_OPTIONS = [
  { value: "seller", label: "Seller" },
  { value: "owner", label: "Owner" },
] as const;

// Adds an EXISTING login by email (the database refuses non-owners, unknown emails and archived Stores).
export function AddMemberDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const add = useAddMember();
  const [email, setEmail] = useState("");
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<MemberRole>("seller");
  // wait for a pause in typing before asking the database for suggestions
  useEffect(() => {
    const t = setTimeout(() => setTyped(email), 250);
    return () => clearTimeout(t);
  }, [email]);
  const suggestions = useEmailSuggestions(typed);
  const shown = (suggestions.data ?? []).filter((e) => e.toLowerCase() !== email.trim().toLowerCase());

  const close = () => {
    setEmail("");
    add.reset();
    onClose();
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    add.mutate({ email, role }, { onSuccess: close });
  };
  const error = add.isError
    ? catalogErrorCode(add.error) === "NOT_FOUND"
      ? "No login with that email. They need an account first."
      : catalogErrorMessage(add.error)
    : undefined;

  return (
    <Dialog open={open} onClose={close} title="Add member" dismissible={!add.isPending}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email" hint="The person must already have a login. Type 3+ letters to see matching logins." error={error}>
          <Input
            type="email"
            required
            autoComplete="off"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              add.reset();
            }}
          />
        </Field>
        {email.trim().length >= SUGGEST_MIN && shown.length > 0 && (
          <ul aria-label="Suggested emails" className="flex flex-wrap gap-2">
            {shown.map((e) => (
              <li key={e}>
                <Button variant="secondary" onClick={() => { setEmail(e); add.reset(); }}>
                  {e}
                </Button>
              </li>
            ))}
          </ul>
        )}
        <Field label="Role">
          <Select aria-label="Role" value={role} onChange={(v) => setRole(v as MemberRole)} options={ROLE_OPTIONS} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={close} disabled={add.isPending}>
            Cancel
          </Button>
          <Button type="submit" disabled={add.isPending || !email.trim()}>
            Add member
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
