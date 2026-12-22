import enUS from "@i18n/en-US.json";
import plPL from "@i18n/pl-PL.json";
import ruRU from "@i18n/ru-RU.json";
import i18next from "i18next";
import { beforeAll, describe, expect, it } from "vitest";

// Copy that once said "1 comments" or "1 filters": each count picks its own
// plural form, in English and in languages with more forms than two.
const i18n = i18next.createInstance();

beforeAll(async () => {
  await i18n.init({
    lng: "en-US",
    resources: { "en-US": enUS, "ru-RU": ruRU, "pl-PL": plPL },
    interpolation: { escapeValue: false },
  });
});

function importContents(lng: string, comments: number, links: number) {
  const t = i18n.getFixedT(lng);
  return t("settings:tasksImportExport.jira.contents", {
    comments: t("settings:tasksImportExport.counts.comments", {
      count: comments,
    }),
    subtasks: t("settings:tasksImportExport.counts.subtasks", { count: 0 }),
    links: t("settings:tasksImportExport.counts.issueLinks", { count: links }),
  });
}

describe("plural copy", () => {
  it("counts an import's comments, sub-tasks and links one by one", () => {
    expect(importContents("en-US", 1, 2)).toBe(
      "1 comment, 0 sub-tasks, 2 issue links",
    );
    expect(importContents("ru-RU", 1, 5)).toBe(
      "1 комментарий, 0 подзадач, 5 связей задач",
    );
    expect(importContents("pl-PL", 2, 1)).toBe(
      "2 komentarze, 0 podzadań, 1 powiązanie zgłoszeń",
    );
  });

  it("says filter or filters in a view's summary", () => {
    const t = i18n.getFixedT("en-US");
    expect(t("views:dialog.summaryUngrouped", { count: 1 })).toBe(
      "1 filter · not grouped",
    );
    expect(t("views:dialog.summary", { count: 3, group: "Status" })).toBe(
      "3 filters · grouped by Status",
    );
  });

  it("says it or they for the modules that still need this one", () => {
    const t = i18n.getFixedT("en-US");
    expect(t("apps:settings.requiredBy", { apps: "Sales", count: 1 })).toBe(
      "Turn off Sales first; it needs this module.",
    );
    expect(
      t("apps:settings.requiredBy", { apps: "Sales and Service", count: 2 }),
    ).toBe("Turn off Sales and Service first; they need this module.");
  });
});
