import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import CustomFieldValue, { SafeLink } from "./custom-field-value";

vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react-i18next")>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("@/hooks/queries/project/use-project-audience", () => ({
  default: (projectId: string | null | undefined) => ({
    data: projectId ? [{ id: "u1", name: "Ada", image: null }] : undefined,
  }),
}));

afterEach(cleanup);

describe("SafeLink", () => {
  it("links http and https addresses in a new tab without an opener", () => {
    render(<SafeLink value="https://example.com/spec" />);
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "https://example.com/spec");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("never turns script or data addresses into links", () => {
    for (const value of [
      "javascript:alert(document.cookie)",
      "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      "vbscript:msgbox(1)",
      "https://user:secret@example.com",
    ]) {
      const { unmount } = render(<SafeLink value={value} />);
      expect(screen.queryByRole("link")).toBeNull();
      expect(screen.getByText(value)).toBeInTheDocument();
      unmount();
    }
  });
});

describe("CustomFieldValue", () => {
  it("shows people by name and someone who left as a former member", () => {
    render(
      <CustomFieldValue type="person" value='["u1","gone"]' projectId="p1" />,
    );
    expect(
      screen.getByText("Ada, tasks:customFieldValue.formerMember"),
    ).toBeInTheDocument();
  });

  it("joins multi-select options and links a URL value", () => {
    const { unmount } = render(
      <CustomFieldValue type="multi_select" value='["Red","Blue"]' />,
    );
    expect(screen.getByText("Red, Blue")).toBeInTheDocument();
    unmount();
    render(<CustomFieldValue type="url" value="http://example.com" />);
    expect(screen.getByRole("link")).toHaveAttribute(
      "href",
      "http://example.com/",
    );
  });

  it("renders nothing for an empty value", () => {
    const { container } = render(<CustomFieldValue type="url" value="" />);
    expect(container).toBeEmptyDOMElement();
  });
});
