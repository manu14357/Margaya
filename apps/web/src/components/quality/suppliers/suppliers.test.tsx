import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PublicScar } from "@/fetchers/quality/supplier-scar-public";
import { HttpError } from "@/lib/http-error";
import { dayBefore, periodLabel } from "./period-steps";
import { PublicScarPage } from "./public-scar-page";
import { isAnswerLate } from "./suppliers-tab";

const m = vi.hoisted(() => ({
  scar: undefined as unknown,
  refetch: vi.fn(),
  mutate: vi.fn(),
}));

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/hooks/queries/quality/use-public-scar", () => ({
  usePublicScar: () => ({
    data: m.scar,
    isPending: false,
    error: null,
    refetch: m.refetch,
  }),
  useAnswerScar: () => ({ mutate: m.mutate, isPending: false }),
}));
vi.mock("@/components/purchasing/public-supplier-frame", async (original) => ({
  ...(await original<
    typeof import("@/components/purchasing/public-supplier-frame")
  >()),
  SupplierFrame: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
  SupplierHeader: ({ children }: { children: ReactNode }) => (
    <header>{children}</header>
  ),
}));

afterEach(cleanup);

describe("supplier quality helpers", () => {
  it("is late only while the supplier owes the answer", () => {
    const scar = { status: "sent" as const, dueDate: "2026-12-10" };
    expect(isAnswerLate(scar, "2026-12-10")).toBe(false);
    expect(isAnswerLate(scar, "2026-12-11")).toBe(true);
    expect(isAnswerLate({ ...scar, status: "rejected" }, "2026-12-11")).toBe(
      true,
    );
    expect(isAnswerLate({ ...scar, status: "responded" }, "2026-12-11")).toBe(
      false,
    );
    expect(isAnswerLate({ ...scar, dueDate: null }, "2026-12-11")).toBe(false);
  });

  it("names a period and steps back over a year", () => {
    expect(periodLabel("2026-12-01", "month", "en-US")).toBe("December 2026");
    expect(periodLabel("2026-10-01", "quarter", "en-US")).toBe("Q4 2026");
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
  });
});

describe("the supplier's page", () => {
  beforeEach(() => {
    m.mutate.mockReset();
    m.refetch.mockReset();
    m.scar = {
      company: { name: "Margaya Works" },
      number: "SCAR-0001",
      issueNumber: "QI-0001",
      supplierName: "Acme",
      status: "sent",
      revision: 3,
      sections: ["containment", "root_cause"],
      request: "Ten parts are out of size",
      dueDate: null,
      responses: {},
      responderName: null,
      respondedAt: null,
      decisionNote: null,
      canAnswer: true,
    } as unknown as PublicScar;
  });
  const field = (name: string) => screen.getByRole("textbox", { name });
  const type = (name: string, value: string) =>
    fireEvent.change(field(name), { target: { value } });
  const send = () =>
    fireEvent.click(
      screen.getByRole("button", { name: "quality:publicScar.send" }),
    );

  it("asks for every section and a name before it sends", () => {
    render(<PublicScarPage token="t" />);
    send();
    expect(m.mutate).not.toHaveBeenCalled();
    expect(
      screen.getAllByText("quality:publicScar.sectionRequired"),
    ).toHaveLength(2);
    type("quality:scar.sections.containment", " Stopped the line ");
    type("quality:scar.sections.root_cause", "Worn tool");
    type("purchasing:public.name", " Pat ");
    send();
    expect(m.mutate.mock.calls[0]?.[0]).toEqual({
      name: "Pat",
      revision: 3,
      responses: { containment: "Stopped the line", root_cause: "Worn tool" },
    });
  });

  it("asks to read a changed request again and keeps what was typed", async () => {
    render(<PublicScarPage token="t" />);
    type("quality:scar.sections.containment", "Stopped");
    type("quality:scar.sections.root_cause", "Worn tool");
    type("purchasing:public.name", "Pat");
    m.mutate.mockImplementationOnce((_body, { onError }) =>
      onError(new HttpError(409, "answered")),
    );
    send();
    expect(m.refetch).toHaveBeenCalledOnce();
    const notice = await screen.findByText("quality:publicScar.changed");
    expect(document.activeElement).toBe(notice);
    m.mutate.mockImplementationOnce((_body, { onError }) =>
      onError(new HttpError(500, "no")),
    );
    send();
    expect(m.refetch).toHaveBeenCalledOnce();
    expect(screen.getByText("quality:publicScar.failed")).toBeTruthy();
    expect(
      (field("quality:scar.sections.containment") as HTMLTextAreaElement).value,
    ).toBe("Stopped");
  });

  it("shows the answer instead of the form once it was sent", () => {
    m.scar = {
      ...(m.scar as PublicScar),
      status: "responded",
      canAnswer: false,
      respondedAt: "2026-12-10T10:00:00Z",
      responderName: "Pat",
      responses: { containment: "Stopped", root_cause: "Worn tool" },
    };
    render(<PublicScarPage token="t" />);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByText("Worn tool")).toBeTruthy();
  });
});
