import { describe, expect, it } from "vitest";
import { nthWeekdayLabel, recurrenceSummary, weekdayNames } from "./recurrence";

// Echoes the key and options, so the tests check what reaches i18next.
const t = (key: string, options?: Record<string, unknown>) =>
  `${key}${options ? ` ${JSON.stringify(options)}` : ""}`;

describe("recurrenceSummary", () => {
  it("names the chosen weekdays in order, in the UI language", () => {
    expect(weekdayNames("en-US")[0]).toBe("Sun");
    const summary = recurrenceSummary(
      { frequency: "weekly", interval: 2, weekdays: [3, 1] },
      t,
      "en-US",
    );
    expect(summary).toBe(
      'tasks:recurrence.summary.weekly {"count":2,"days":"Mon, Wed"}',
    );
  });

  it("falls back to the anchor's weekday and day of the month", () => {
    expect(
      recurrenceSummary(
        { frequency: "weekly", interval: 1, anchorDate: "2026-10-20" },
        t,
        "en-US",
      ),
    ).toContain('"days":"Tue"');
    expect(
      recurrenceSummary(
        { frequency: "monthly", interval: 1, anchorDate: "2026-10-20" },
        t,
        "en-US",
      ),
    ).toContain('"day":20');
  });

  it("leaves the day out of a weekly rule with no day yet", () => {
    expect(
      recurrenceSummary({ frequency: "weekly", interval: 1 }, t, "en-US"),
    ).toBe('tasks:recurrence.summary.weeklyAnyDay {"count":1}');
  });

  it("adds the end date or the count", () => {
    expect(
      recurrenceSummary(
        { frequency: "daily", interval: 1, endDate: "2026-12-31" },
        t,
        "en-US",
      ),
    ).toMatch(/^tasks:recurrence\.summary\.until .*Dec 31, 2026/);
    expect(
      recurrenceSummary(
        { frequency: "daily", interval: 1, maxOccurrences: 5 },
        t,
        "en-US",
      ),
    ).toMatch(/^tasks:recurrence\.summary\.times .*"count":5/);
  });
});

describe("a weekday of the month", () => {
  it("names the week and the weekday", () => {
    expect(nthWeekdayLabel(2, 2, t, "en-US")).toBe(
      'tasks:recurrence.nth.second.masculine {"weekday":"Tuesday"}',
    );
    expect(nthWeekdayLabel(-1, 5, t, "de-DE")).toBe(
      'tasks:recurrence.nth.last.masculine {"weekday":"Freitag"}',
    );
  });

  it.each([
    ["ru-RU", 3, "feminine", "среда"],
    ["ru-RU", 0, "neuter", "воскресенье"],
    ["ru-RU", 2, "masculine", "вторник"],
    ["el-GR", 6, "neuter", "Σάββατο"],
    ["it-IT", 0, "feminine", "domenica"],
    ["pt-BR", 1, "feminine", "segunda-feira"],
    ["pt-BR", 6, "masculine", "sábado"],
    ["pl-PL", 3, "feminine", "środa"],
    ["uk-UA", 5, "feminine", "пʼятниця"],
    ["mk-MK", 0, "feminine", "недела"],
  ])(
    "agrees with the weekday's gender in %s (%i)",
    (language, weekday, gender, name) => {
      expect(nthWeekdayLabel(1, weekday, t, language)).toBe(
        `tasks:recurrence.nth.first.${gender} {"weekday":"${name}"}`,
      );
    },
  );

  it("summarises a monthly and a yearly repeat", () => {
    const rule = { interval: 1, monthWeek: 2, monthWeekday: 2 };
    const day =
      'tasks:recurrence.nth.second.masculine {\\"weekday\\":\\"Tuesday\\"}';
    expect(
      recurrenceSummary({ ...rule, frequency: "monthly" }, t, "en-US"),
    ).toBe(`tasks:recurrence.summary.monthlyNth {"count":1,"day":"${day}"}`);
    expect(
      recurrenceSummary(
        { ...rule, frequency: "yearly", interval: 2, anchorDate: "2026-10-13" },
        t,
        "en-US",
      ),
    ).toBe(
      `tasks:recurrence.summary.yearlyNth {"count":2,"day":"${day}","month":"October"}`,
    );
  });

  it("uses the month's form next to a day, or its own name where that is a number", () => {
    const yearly = {
      frequency: "yearly",
      interval: 1,
      monthWeek: 1,
      monthWeekday: 1,
      anchorDate: "2026-10-05",
    };
    expect(recurrenceSummary(yearly, t, "ru-RU")).toContain(
      '"month":"октября"',
    );
    expect(recurrenceSummary(yearly, t, "ja-JP")).toContain('"month":"10月"');
  });

  it("keeps the day number without both parts", () => {
    expect(
      recurrenceSummary(
        { frequency: "monthly", interval: 1, monthWeek: 2, monthDay: 9 },
        t,
        "en-US",
      ),
    ).toBe('tasks:recurrence.summary.monthly {"count":1,"day":9}');
  });
});
