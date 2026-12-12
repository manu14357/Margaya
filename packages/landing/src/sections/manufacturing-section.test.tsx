import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import messages from "../../../../i18n/en-US.json";
import { LandingCopyProvider } from "../copy";
import { type LandingLinks, LandingLinksProvider } from "../links";
import { ManufacturingSection } from "./manufacturing-section";

const copy = messages.landing;
const links = {
  home: "/",
  signIn: "/sign-in",
  signUp: "/sign-up",
  selfHost: "/docs/core/installation",
  docs: "/docs",
  apiReference: "/docs/api-reference/introduction",
  github: "https://example.com/margaya",
  features: {
    plan: "/features/plan",
    views: "/features/views",
    ai: "/features/ai",
    docs: "/features/docs",
    automate: "/features/automate",
    selfHost: "/features/self-host",
  },
} as LandingLinks;

afterEach(cleanup);

describe("ManufacturingSection", () => {
  it("names the plant apps and links the manufacturing guide", () => {
    render(
      <LandingCopyProvider copy={copy}>
        <LandingLinksProvider links={links}>
          <ManufacturingSection />
        </LandingLinksProvider>
      </LandingCopyProvider>,
    );
    const section = screen.getByRole("region", {
      name: copy.home.manufacturing.title,
    });
    expect(section.id).toBe("manufacturing");
    expect(within(section).getByText("Margaya for manufacturing")).toBeTruthy();
    const items = within(section).getAllByRole("heading", { level: 3 });
    expect(items.map((item) => item.textContent)).toEqual([
      "Plan",
      "Make",
      "Stock and lots",
      "Quality",
      "Maintenance",
      "Sell and service",
      "Live floor screens",
      "On your own server",
    ]);
    expect(
      within(section)
        .getByRole("link", { name: copy.home.manufacturing.cta })
        .getAttribute("href"),
    ).toBe("/docs/core/manufacturing");
  });
});
