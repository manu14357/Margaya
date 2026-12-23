import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GlossaryDialog } from "./glossary-dialog";

const words: Record<string, string> = {
  "glossary:terms.ncr.term": "NCR",
  "glossary:terms.ncr.definition":
    "A record that something did not meet its requirement.",
  "glossary:terms.mttr.term": "Mean time to repair",
  "glossary:terms.mttr.definition": "The average time a repair takes.",
  "glossary:terms.lockDate.term": "Lock date",
  "glossary:terms.lockDate.definition": "The date up to which time is closed.",
};

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      words[key] ?? (options ? `${key} ${JSON.stringify(options)}` : key),
  }),
}));

afterEach(cleanup);

describe("GlossaryDialog", () => {
  it("starts at the module's words and searches every module", async () => {
    render(
      <GlossaryDialog open onOpenChange={() => {}} category="maintenance" />,
    );
    expect(await screen.findByText("Mean time to repair")).toBeTruthy();
    expect(screen.queryByText("NCR")).toBeNull();

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "requirement" },
    });
    expect(screen.getByText("NCR")).toBeTruthy();
    expect(screen.queryByText("Mean time to repair")).toBeNull();

    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "zzz" },
    });
    expect(screen.getByText('glossary:empty {"query":"zzz"}')).toBeTruthy();
  });

  it("switches between modules and all", async () => {
    render(<GlossaryDialog open onOpenChange={() => {}} category="quality" />);
    await screen.findByText("NCR");
    fireEvent.click(screen.getByRole("button", { name: "glossary:all" }));
    expect(screen.getByText("Lock date")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "glossary:categories.costing" }),
    );
    expect(screen.getByText("Lock date")).toBeTruthy();
    expect(screen.queryByText("NCR")).toBeNull();
  });
});
