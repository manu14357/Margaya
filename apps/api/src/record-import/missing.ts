import { z } from "../openapi";
import { type CellProblem, cellProblem } from "./problems";

// Names a file uses that the workspace doesn't have yet: categories and
// units on items, customers and suppliers on orders. A check lists them;
// with createMissing (and the right to create that kind) the import makes
// them first instead of refusing their rows. Nothing is made by a check.

export const MISSING_KINDS = [
  "category",
  "unit",
  "customer",
  "supplier",
] as const;
export type MissingKind = (typeof MISSING_KINDS)[number];

export type MissingLookup = {
  kind: MissingKind;
  /** As the file first spells it. */
  value: string;
  rows: number;
  /** Whether the person may create this kind here. */
  allowed: boolean;
};

/** Most missing names a report lists. */
const MAX_LISTED = 100;

export const createMissingField = z.boolean().optional().openapi({
  description:
    "Create the categories, units, customers or suppliers the file names that don't exist yet, where your role may create them; they are listed in the report as missing.",
});

export const missingLookupsSchema = z
  .array(
    z.object({
      kind: z.enum(MISSING_KINDS),
      value: z.string(),
      rows: z.number().int(),
      allowed: z.boolean().openapi({
        description: "Whether your role may create this kind of record.",
      }),
    }),
  )
  .openapi({
    description: `Names the file uses that don't exist yet (at most ${MAX_LISTED}). With createMissing, those you may create are made by the import.`,
  });

const keyOf = (kind: MissingKind, value: string) =>
  `${kind}\n${value.replace(/\s+/g, " ").trim().toLowerCase()}`;

/** The missing names of one import, and whether to make them. */
export function missingLookups(input: {
  createMissing: boolean;
  allowed: Partial<Record<MissingKind, boolean>>;
}) {
  const found = new Map<string, MissingLookup>();
  return {
    /**
     * Notes a name the workspace lacks. Answers null when the import makes
     * it, else the problem for the row.
     */
    note(kind: MissingKind, value: string, column: string): CellProblem | null {
      const key = keyOf(kind, value);
      const allowed = input.allowed[kind] ?? false;
      const entry = found.get(key);
      if (entry) entry.rows += 1;
      else found.set(key, { kind, value: value.trim(), rows: 1, allowed });
      return input.createMissing && allowed
        ? null
        : cellProblem(column, "not_found", { value });
    },
    /** The names the import makes, of one kind, as first spelled. */
    toCreate(kind: MissingKind): string[] {
      if (!input.createMissing) return [];
      return [...found.values()]
        .filter((entry) => entry.kind === kind && entry.allowed)
        .map((entry) => entry.value);
    },
    /** The made record of a name, once it was made. */
    key: keyOf,
    list(): MissingLookup[] {
      return [...found.values()].slice(0, MAX_LISTED);
    },
  };
}

export type MissingLookups = ReturnType<typeof missingLookups>;
