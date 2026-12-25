import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RequestFormPage from "./request-form-page";

const m = vi.hoisted(() => ({ submit: vi.fn() }));

vi.mock("react-i18next", () => ({
  initReactI18next: { type: "3rdParty", init: vi.fn() },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: { language: "en-US" },
  }),
}));
vi.mock("@/components/page-title", () => ({ default: () => null }));
vi.mock("./public-form-shell", () => ({
  Shell: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@/hooks/mutations/intake-sources/use-intake-source-mutations", () => ({
  useSubmitPublicIntakeForm: () => ({
    mutateAsync: m.submit,
    isPending: false,
  }),
}));
vi.mock("@/hooks/queries/intake-sources/use-intake-sources", () => ({
  usePublicIntakeForm: () => ({
    isLoading: false,
    isError: false,
    data: {
      title: "Report",
      intro: null,
      fields: { description: "off", email: "off", name: "required" },
      customFields: [
        {
          id: "f1",
          name: "Machine",
          type: "text",
          options: null,
          required: true,
        },
      ],
      photos: { mode: "off", maxFiles: 0, maxFileBytes: 0 },
      preset: null,
      reporterUpdates: false,
    },
  }),
}));

afterEach(() => {
  cleanup();
  m.submit.mockReset();
});

describe("RequestFormPage", () => {
  it("marks what is missing, goes to the first one and unmarks it when filled", async () => {
    render(<RequestFormPage token="t" />);
    const title = screen.getByLabelText(/titleLabel/);
    const machine = screen.getByLabelText(/Machine/);
    const name = screen.getByLabelText(/nameLabel/);
    expect(title).not.toHaveAttribute("aria-invalid");

    fireEvent.click(screen.getByRole("button", { name: /submit/ }));
    expect(m.submit).not.toHaveBeenCalled();
    for (const field of [title, machine, name]) {
      expect(field).toHaveAttribute("aria-invalid", "true");
    }
    await waitFor(() => expect(title).toHaveFocus());

    fireEvent.change(title, { target: { value: "It leaks" } });
    expect(title).not.toHaveAttribute("aria-invalid");
    expect(machine).toHaveAttribute("aria-invalid", "true");
  });
});
