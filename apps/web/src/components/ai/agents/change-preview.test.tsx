import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChangePreview } from "./change-preview";

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values?.project ? `${key} ${String(values.project)}` : key,
  }),
}));
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));
vi.mock("@/components/ai/ai-markdown", () => ({
  default: ({ text }: { text: string }) => <span>{text}</span>,
}));

afterEach(cleanup);

const change = {
  op: "comment",
  taskId: "t1",
  projectId: "p2",
  taskLabel: "API-1 Rotate tokens",
  content: "Copied from web.",
};

describe("ChangePreview", () => {
  it("says plainly when the change is in another project", () => {
    render(<ChangePreview change={change} otherProject={{ name: "API" }} />);
    expect(
      screen.getByText("ai:agents.change.otherProject API"),
    ).toBeInTheDocument();
  });

  it("says so without a name when the reader can't see that project", () => {
    render(<ChangePreview change={change} otherProject={{ name: null }} />);
    expect(
      screen.getByText("ai:agents.change.otherProjectUnnamed"),
    ).toBeInTheDocument();
  });

  it("says nothing for a change in the run's own project", () => {
    render(<ChangePreview change={change} otherProject={null} />);
    expect(screen.getByText("API-1 Rotate tokens")).toBeInTheDocument();
    expect(
      screen.queryByText(/ai:agents\.change\.otherProject/),
    ).not.toBeInTheDocument();
  });
});
