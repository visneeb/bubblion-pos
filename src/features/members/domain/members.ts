import { z } from "zod";

// list_store_members() (migration 610): an Owner of THIS Store reads its memberships. The client never decides who
// may change what; these helpers only shape the list and pre-disable actions the database would refuse anyway.
export const memberSchema = z.object({
  user_id: z.string(),
  display_name: z.string(),
  role: z.enum(["owner", "seller"]),
  is_active: z.boolean(),
  /** profiles.is_active: a globally switched-off account cannot sign in whatever its membership says. */
  profile_active: z.boolean(),
  created_at: z.string(),
});
export type Member = z.infer<typeof memberSchema>;
export type MemberRole = Member["role"];

export const parseMembers = (data: unknown): Member[] =>
  z.array(memberSchema).parse(data);

export const memberName = (m: Pick<Member, "display_name">) =>
  m.display_name.trim() || "Unnamed member";

/** At least one of role / active; omitted means "leave as is" (the RPC takes NULL for that). */
export type MemberChange = { role?: MemberRole; active?: boolean };

/** True when this member is the only active Owner: removing them is refused with LAST_OWNER, so the UI disables it. */
export function isLastActiveOwner(members: readonly Member[], userId: string) {
  const owners = members.filter((m) => m.role === "owner" && m.is_active);
  return owners.length === 1 && owners[0]?.user_id === userId;
}

/** Would this change remove the signed-in user's own Owner access (they leave the page afterwards)? */
export const costsOwnAccess = (m: Member, selfId: string, c: MemberChange) =>
  m.user_id === selfId && (c.role === "seller" || c.active === false);

/** The change a role button makes. */
export const otherRole = (role: MemberRole): MemberRole =>
  role === "owner" ? "seller" : "owner";

/** Whether `change` would take away the last active Owner (the database refuses it with LAST_OWNER). */
export const wouldRemoveLastOwner = (
  members: readonly Member[],
  m: Member,
  c: MemberChange,
) =>
  isLastActiveOwner(members, m.user_id) &&
  (c.role === "seller" || c.active === false);

export type MemberFilter = "all" | "active" | "disabled";

export const filterMembers = (members: readonly Member[], f: MemberFilter) =>
  f === "all" ? [...members] : members.filter((m) => m.is_active === (f === "active"));

export const memberInitial = (m: Pick<Member, "display_name">) =>
  [...memberName(m)][0]?.toUpperCase() ?? "?";
