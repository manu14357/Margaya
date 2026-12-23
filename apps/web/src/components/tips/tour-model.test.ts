import { describe, expect, it } from "vitest";
import enUS from "../../../../../i18n/en-US.json";
import { activeTab, tipPage } from "./tip-pages";
import { TIP_SETS } from "./tip-sets";
import { mayAutoStart, placeCard, presentSteps, tipSetId } from "./tour-model";

const WS = "/dashboard/workspace/ws1";

describe("tipPage", () => {
  it.each([
    [WS, "home", false],
    [`${WS}/`, "home", false],
    [`${WS}/production`, "production", true],
    [`${WS}/production/orders/o1`, "production.order", false],
    [`${WS}/sales/quotes/q1`, "sales.quote", false],
    [`${WS}/service/customers/c1`, "sales.customer", false],
    [`${WS}/project/p1/board`, "board", false],
    [`${WS}/project/p1/task/t1`, "task", false],
    [`${WS}/task/ABC-1`, "task", false],
    [`${WS}/project/p1/pages/x`, "page", false],
    [`${WS}/project/p1/whiteboards`, "whiteboards", false],
    ["/dashboard/settings/workspace/general", "settings", false],
  ])("%s is %s", (path, key, tabbed) => {
    expect(tipPage(path)).toEqual({ key, tabbed });
  });

  it("has no tours on setup and sign-in pages", () => {
    expect(tipPage("/onboarding")).toBeNull();
    expect(tipPage("/auth/sign-in")).toBeNull();
    expect(tipPage("/dashboard/workspace/create")).toBeNull();
  });
});

describe("activeTab", () => {
  it("reads the open tab of the tab row", () => {
    const root = document.createElement("div");
    root.innerHTML = `<nav data-slot="view-tabs">
      <span data-view-tab="orders"><button role="tab" aria-selected="false"></button></span>
      <span data-view-tab="queue"><button role="tab" aria-selected="true"></button></span>
    </nav>`;
    expect(activeTab(root)).toBe("queue");
    expect(activeTab(document.createElement("div"))).toBeNull();
  });
});

describe("tipSetId", () => {
  it("uses the open tab on module pages", () => {
    expect(tipSetId({ key: "production", tabbed: true }, "orders")).toBe(
      "production.orders",
    );
    expect(tipSetId({ key: "production", tabbed: true }, null)).toBeNull();
    expect(tipSetId({ key: "production", tabbed: true }, "nope")).toBeNull();
  });

  it("uses the page key elsewhere", () => {
    expect(tipSetId({ key: "board", tabbed: false }, null)).toBe("board");
    expect(tipSetId({ key: "unknown", tabbed: false }, null)).toBeNull();
  });
});

describe("the tip sets", () => {
  const flat = (path: string) =>
    path
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        enUS,
      );

  it("say every step in en-US, short and with balanced marks", () => {
    for (const [id, steps] of Object.entries(TIP_SETS)) {
      expect(steps.length, id).toBeGreaterThan(0);
      expect(steps.length, id).toBeLessThanOrEqual(3);
      for (const step of steps) {
        const [namespace, path] = step.text.split(":");
        const text = flat(`${namespace}.${path}`);
        expect(typeof text, step.text).toBe("string");
        expect((text as string).length, step.text).toBeLessThan(160);
        expect(((text as string).match(/<b>/g) ?? []).length, step.text).toBe(
          ((text as string).match(/<\/b>/g) ?? []).length,
        );
      }
    }
  });

  it("cover every tab of every module", () => {
    const tabs: Record<string, string[]> = {
      items: ["items", "categories", "changes", "settings"],
      inventory: [
        "stock",
        "documents",
        "movements",
        "counts",
        "locations",
        "kanban",
        "settings",
      ],
      lots: ["lots", "recalls", "settings"],
      maintenance: [
        "orders",
        "plans",
        "workCenters",
        "machines",
        "processes",
        "failureModes",
        "kpis",
        "settings",
      ],
      production: ["orders", "queue", "instructions", "dashboard", "settings"],
      purchasing: [
        "orders",
        "requests",
        "suppliers",
        "quotes",
        "dashboard",
        "settings",
      ],
      quality: ["issues", "actions", "gauges", "dashboard", "settings"],
      sales: [
        "orders",
        "quotes",
        "invoices",
        "customers",
        "pipeline",
        "prices",
        "dashboard",
        "settings",
      ],
      service: [
        "jobs",
        "dispatch",
        "units",
        "returns",
        "customers",
        "invoices",
        "settings",
      ],
      people: [
        "people",
        "skills",
        "absences",
        "attendance",
        "weeks",
        "contractors",
        "suggestions",
        "settings",
      ],
      scheduling: ["timeline", "board", "staffing", "capacity", "settings"],
      costing: ["projects", "expenses", "rates", "exports", "settings"],
    };
    for (const [module, list] of Object.entries(tabs)) {
      for (const tab of list) {
        expect(TIP_SETS[`${module}.${tab}`], `${module}.${tab}`).toBeDefined();
      }
    }
    for (const page of [
      "home",
      "board",
      "backlog",
      "task",
      "pages",
      "page",
      "whiteboards",
      "whiteboard",
      "settings",
    ]) {
      expect(TIP_SETS[page], page).toBeDefined();
    }
  });
});

describe("presentSteps", () => {
  it("keeps only steps whose control is on the screen", () => {
    const steps = [
      { anchor: "a", text: "x" },
      { anchor: "b", text: "y" },
    ];
    expect(presentSteps(steps, (anchor) => anchor === "b")).toEqual([steps[1]]);
  });
});

describe("mayAutoStart", () => {
  const base = {
    id: "board",
    tipsOff: false,
    seen: [] as string[],
    shownThisSession: new Set<string>(),
    automated: false,
    optedIn: false,
  };

  it("starts a new page's tour once", () => {
    expect(mayAutoStart(base)).toBe(true);
    expect(mayAutoStart({ ...base, seen: ["board"] })).toBe(false);
    expect(
      mayAutoStart({ ...base, shownThisSession: new Set(["board"]) }),
    ).toBe(false);
  });

  it("never starts when tips are off or in an automated browser", () => {
    expect(mayAutoStart({ ...base, tipsOff: true })).toBe(false);
    expect(mayAutoStart({ ...base, automated: true })).toBe(false);
    expect(mayAutoStart({ ...base, automated: true, optedIn: true })).toBe(
      true,
    );
  });
});

describe("placeCard", () => {
  const card = { width: 320, height: 150 };

  it("floats under the control, kept on screen", () => {
    const placement = placeCard({
      anchor: { top: 40, left: 1400, width: 30, height: 30 },
      viewport: { width: 1440, height: 900 },
      card,
    });
    expect(placement).toEqual({
      mode: "float",
      side: "bottom",
      top: 80,
      left: 1440 - 320 - 8,
    });
  });

  it("goes over the control when there is no room below", () => {
    const placement = placeCard({
      anchor: { top: 820, left: 100, width: 100, height: 30 },
      viewport: { width: 1440, height: 900 },
      card,
    });
    expect(placement).toMatchObject({ mode: "float", side: "top", top: 660 });
  });

  it("goes beside a control as tall as the screen", () => {
    expect(
      placeCard({
        anchor: { top: 0, left: 0, width: 64, height: 960 },
        viewport: { width: 1440, height: 960 },
        card,
      }),
    ).toEqual({ mode: "float", side: "end", top: 405, left: 74 });
  });

  it("is a sheet on the far edge on phones, never over the control", () => {
    expect(
      placeCard({
        anchor: { top: 50, left: 10, width: 40, height: 40 },
        viewport: { width: 390, height: 844 },
        card,
      }),
    ).toEqual({ mode: "sheet", edge: "bottom" });
    expect(
      placeCard({
        anchor: { top: 780, left: 10, width: 40, height: 40 },
        viewport: { width: 390, height: 844 },
        card,
      }),
    ).toEqual({ mode: "sheet", edge: "top" });
  });
});
