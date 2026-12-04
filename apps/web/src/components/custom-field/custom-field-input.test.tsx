import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomFieldInput from "./custom-field-input";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/hooks/queries/project/use-project-audience", () => ({
  default: () => ({ data: [{ id: "u1", name: "Ada", image: null }] }),
}));

afterEach(cleanup);

const field = (type: string) => ({
  id: "f1",
  name: "Spec",
  type,
  required: false,
  options: null,
});

describe("CustomFieldInput", () => {
  it("edits a link, saves it on leaving, and opens only safe links", () => {
    const onChange = vi.fn();
    const onCommit = vi.fn();
    const { rerender } = render(
      <CustomFieldInput
        field={field("url")}
        value=""
        projectId="p1"
        onChange={onChange}
        onCommit={onCommit}
        inputId="spec"
      />,
    );
    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "https://example.com" } });
    expect(onChange).toHaveBeenCalledWith("https://example.com");

    rerender(
      <CustomFieldInput
        field={field("url")}
        value=" https://example.com "
        projectId="p1"
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    fireEvent.blur(screen.getByRole("textbox"));
    expect(onCommit).toHaveBeenCalledWith("https://example.com");
    expect(screen.getByRole("link")).toHaveAttribute(
      "rel",
      "noopener noreferrer",
    );

    rerender(
      <CustomFieldInput
        field={field("url")}
        value="javascript:alert(1)"
        projectId="p1"
        onChange={onChange}
        onCommit={onCommit}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("textbox")).toHaveAttribute("aria-invalid", "true");
  });

  it("shows a formula's result without any way to edit it", () => {
    render(
      <CustomFieldInput
        field={field("formula")}
        value="42"
        projectId="p1"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText("42")).toBeInTheDocument();
    expect(
      screen.getByText("tasks:customFieldValue.calculated"),
    ).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("names the chosen people on its trigger", () => {
    render(
      <CustomFieldInput
        field={field("person")}
        value='["u1"]'
        projectId="p1"
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByRole("button", { name: "Spec: Ada" })).toBeEnabled();
  });
});
