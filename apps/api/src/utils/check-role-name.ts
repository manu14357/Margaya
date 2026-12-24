// A member can hold several roles, stored as "planner,buyer": a comma inside
// one name would split it. 64 is what project access and invitations accept.
const MAX_ROLE_NAME_LENGTH = 64;

/** Why a custom role can't have this name, or null when it can. */
export function roleNameProblem(name: string): string | null {
  if (!name.trim()) return "Enter a name for the role.";
  if (name !== name.trim()) {
    return "A role name can't start or end with a space.";
  }
  if (name.length > MAX_ROLE_NAME_LENGTH) {
    return `A role name can have at most ${MAX_ROLE_NAME_LENGTH} characters.`;
  }
  if (/[,<>{}\p{Cc}]/u.test(name)) {
    return "A role name can't contain commas, brackets or line breaks.";
  }
  return null;
}
