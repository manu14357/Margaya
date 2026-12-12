import { describe, expect, it, vi } from "vitest";

vi.mock("../../../apps/api/src/database", () => ({ default: {} }));
vi.mock("../../../apps/api/src/record-import/importer-locale", () => ({
  importerLocale: vi.fn(async () => "fr-FR"),
}));

import { parseWorkCenterCsv } from "../../../apps/api/src/maintenance/work-center-csv";
import {
  localYesNo,
  type RecordImportDefinition,
  runRecordImport,
  yesNoWordsOf,
} from "../../../apps/api/src/record-import";

// P5-15: the importing person's own words for yes, no, true and false.

describe("yes and no words", () => {
  it("knows the words of each language, by its language part", () => {
    expect(localYesNo("Ja", yesNoWordsOf("de-DE"))).toBe("true");
    expect(localYesNo(" NEIN ", yesNoWordsOf("de-AT"))).toBe("false");
    expect(localYesNo("não", yesNoWordsOf("pt-BR"))).toBe("false");
    expect(localYesNo("Sí", yesNoWordsOf("es-ES"))).toBe("true");
    expect(localYesNo("да", yesNoWordsOf("ru-RU"))).toBe("true");
    expect(localYesNo("はい", yesNoWordsOf("ja-JP"))).toBe("true");
    expect(localYesNo("否", yesNoWordsOf("zh-CN"))).toBe("false");
    expect(localYesNo("hayır", yesNoWordsOf("tr-TR"))).toBe("false");
  });

  it("has none for English or an unknown language, and no single letters", () => {
    expect(yesNoWordsOf("en-US")).toBeNull();
    expect(yesNoWordsOf("xx")).toBeNull();
    expect(yesNoWordsOf(null)).toBeNull();
    expect(localYesNo("j", yesNoWordsOf("de-DE"))).toBeNull();
    expect(localYesNo("oui", yesNoWordsOf("de-DE"))).toBeNull();
    for (const locale of ["de", "fr", "pt", "pl", "id", "tr", "ru"]) {
      const words = yesNoWordsOf(locale);
      for (const one of [...(words?.yes ?? []), ...(words?.no ?? [])]) {
        expect(one.length, `${locale}: ${one}`).toBeGreaterThan(1);
      }
    }
  });
});

describe("an import with a yes/no column", () => {
  it("reads the importer's words in yes/no columns only", async () => {
    const seen: Record<string, string>[] = [];
    const definition: RecordImportDefinition<"name" | "active", null, null> = {
      columns: [
        { key: "name", required: true },
        { key: "active", yesNo: true },
      ],
      maxRows: 10,
      prepare: async () => null,
      check: (cells) => {
        seen.push({ ...cells });
        return { ok: true, action: "skip", value: null };
      },
      commit: async () => ({ created: 0, updated: 0 }),
    };
    await runRecordImport(definition, {
      workspaceId: "ws",
      csv: "name,active\nOui,oui\nNon,Faux\nX,yes",
      dryRun: true,
    });
    expect(seen).toEqual([
      { name: "Oui", active: "true" },
      { name: "Non", active: "false" },
      { name: "X", active: "yes" },
    ]);
  });
});

describe("the work center import, with its own reader", () => {
  it("takes the importer's words for yes and no, and English always", () => {
    const words = yesNoWordsOf("de-DE");
    const { rows, problems } = parseWorkCenterCsv(
      "name,always_on,active\nJa,ja,Nein\nB,yes,no\n",
      words,
    );
    expect(problems).toEqual([]);
    expect(
      rows.map(({ name, alwaysOn, active }) => [name, alwaysOn, active]),
    ).toEqual([
      ["Ja", true, false],
      ["B", true, false],
    ]);
    // Without the words a German "ja" is refused, as before.
    expect(parseWorkCenterCsv("name,always_on\nA,ja\n").problems).toHaveLength(
      1,
    );
  });
});
