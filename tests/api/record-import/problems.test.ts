import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CodedError,
  cellProblem,
  IMPORT_REASONS,
  ImportRowError,
  type RecordImportDefinition,
  runRecordImport,
  thrownProblem,
} from "../../../apps/api/src/record-import";
import {
  cleanCurrency,
  cleanEmail,
  cleanLine,
} from "../../../apps/api/src/supplier/clean";

const words = JSON.parse(
  readFileSync(new URL("../../../i18n/en-US.json", import.meta.url), "utf8"),
).setupChecklist.import.reasons as Record<string, string>;

const thrown = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return thrownProblem("cell", error);
  }
  throw new Error("nothing was refused");
};

describe("what an import finds wrong", () => {
  it("has words for every code, with the same values", () => {
    const names = (text: string) =>
      [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, name]) => name).sort();
    for (const [code, text] of Object.entries(IMPORT_REASONS)) {
      const shown = words[code] ?? words[`${code}_other`];
      expect(shown, code).toBeTruthy();
      expect(names(shown ?? ""), code).toEqual(names(text));
    }
  });

  it("keeps the code of a check that single edits use too", () => {
    expect(thrown(() => cleanLine("abcd", "name", 3))).toMatchObject({
      column: "cell",
      code: "too_long",
      values: { max: 3 },
    });
    expect(thrown(() => cleanEmail("nobody", "email")).code).toBe("not_email");
    expect(thrown(() => cleanCurrency("XXQ")).code).toBe("not_currency");
    // What a single edit answers is unchanged.
    expect(() => cleanLine("abcd", "name", 3)).toThrow(
      "name: at most 3 characters",
    );
    expect(thrown(() => JSON.parse("{")).code).toBe("invalid");
  });

  it("names the row a refused write is about", async () => {
    const definition: RecordImportDefinition<"name", string, null> = {
      columns: [{ key: "name", required: true }],
      maxRows: 10,
      prepare: async () => null,
      check: (cells) => ({ ok: true, action: "create", value: cells.name }),
      commit: async () => {
        throw new ImportRowError(
          3,
          new CodedError("number_taken", { name: "Ana", value: "7" }),
        );
      },
    };
    const report = await runRecordImport(definition, {
      workspaceId: "w1",
      csv: "name\nA\nB\n",
    });
    expect(report).toMatchObject({
      committed: false,
      problems: [
        {
          row: 3,
          code: "number_taken",
          message: "Ana already has the number 7",
        },
      ],
    });
  });

  it("fills in the English sentence", () => {
    expect(cellProblem("unit", "not_found", { value: "XX" }).message).toContain(
      "XX",
    );
  });
});
