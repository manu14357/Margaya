/**
 * Which of a group's people one click adds: those who can be assigned here
 * (listed in `people`), not yet assigned, in the group's order, and no more
 * than `room`.
 */
export function groupAdditions(
  memberIds: readonly string[],
  people: readonly { id: string }[],
  selectedIds: readonly string[],
  room: number,
): string[] {
  if (room <= 0) return [];
  const eligible = new Set(people.map((person) => person.id));
  const selected = new Set(selectedIds);
  return memberIds
    .filter((id) => eligible.has(id) && !selected.has(id))
    .slice(0, room);
}
