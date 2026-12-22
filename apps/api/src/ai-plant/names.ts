import { eq } from "drizzle-orm";
import db from "../database";
import { userTable, workspaceUserTable } from "../database/schema";

// Notes and comments may name colleagues. A handover, a cause or a report is
// about the work, so members' names are taken out before a model reads them.

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Takes whole names out in any case, and parts of one when capitalised. */
export function scrubNames(text: string, names: readonly string[]): string {
  const whole = names.map((name) => name.trim()).filter((name) => name);
  const parts = [
    ...new Set(
      whole
        .flatMap((name) => name.split(/\s+/))
        .filter((part) => part.length >= 3 && /^\p{Lu}/u.test(part)),
    ),
  ];
  const swap = (value: string, words: string[], flags: string) =>
    words.length === 0
      ? value
      : value.replace(
          new RegExp(
            `(?<![\\p{L}\\p{N}])@?(?:${words
              .sort((a, b) => b.length - a.length)
              .map(literal)
              .join("|")})(?![\\p{L}\\p{N}])`,
            flags,
          ),
          "[a colleague]",
        );
  return swap(swap(text, whole, "giu"), parts, "gu");
}

export async function nameScrubber(workspaceId: string) {
  const rows = await db
    .select({ name: userTable.name })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(eq(workspaceUserTable.workspaceId, workspaceId));
  const names = rows.flatMap(({ name }) => name ?? []);
  return (text: string | null | undefined) =>
    text?.trim() ? scrubNames(text.trim(), names) : null;
}
