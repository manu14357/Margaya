import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MargayaBranding } from "./margaya-branding";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

afterEach(cleanup);

describe("MargayaBranding", () => {
  it("is a 44px touch target on coarse pointers without growing its footer", () => {
    render(<MargayaBranding />);
    const link = screen.getByTestId("margaya-branding");
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    // The box itself is the target, so it is measurable and never clipped.
    expect(link.className).toContain("pointer-coarse:min-h-11");
    // 44px tall minus 2 x 14px of negative margin: the old 16px line.
    expect(link.className).toContain("pointer-coarse:-my-3.5");
    expect(link).toHaveTextContent(
      "publicProject:branding.poweredBy common:appName",
    );
  });
});
