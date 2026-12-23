import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import messages from "../../../i18n/en-US.json";
import { LandingPage, LandingProviders } from "./landing-page";
import type { LandingLinks } from "./links";

const copy = messages.landing;
const links: LandingLinks = {
  home: "/",
  signUp: "/sign-up",
  selfHost: "/docs/core/installation",
  docs: "/docs/core",
  apiReference: "/docs/api-reference/introduction",
  github: "https://example.com/margaya",
  features: {
    plan: "/features/plan",
    views: "/features/views",
    ai: "/features/ai",
    docs: "/features/docs",
    automate: "/features/automate",
    manufacturing: "/features/manufacturing",
    selfHost: "/features/self-host",
  },
};

function renderPage() {
  render(
    <LandingProviders copy={copy} links={links}>
      <LandingPage chrome={false} />
    </LandingProviders>,
  );
  return screen.getByRole("main");
}

afterEach(cleanup);

describe("LandingPage", () => {
  it("tells one short story, in order", () => {
    const main = renderPage();
    const ids = [...main.querySelectorAll("section[id]")]
      .map((section) => section.id)
      // The FAQ's answers are regions with generated ids.
      .filter((id) => /^[a-z-]+$/.test(id));
    expect(ids).toEqual([
      "views",
      "plan",
      "run",
      "know",
      "ai",
      "own-it",
      "faq",
      "get-started",
    ]);
  });

  it("has one h1 and never skips a heading level", () => {
    const main = renderPage();
    const levels = [...main.querySelectorAll("h1, h2, h3, h4")]
      .filter((heading) => !heading.closest("[data-demo-stage]"))
      .map((heading) => Number(heading.tagName[1]));
    expect(levels[0]).toBe(1);
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    for (const [index, level] of levels.entries()) {
      expect(level - (levels[index - 1] ?? 0)).toBeLessThanOrEqual(1);
    }
  });

  it("leads to every feature page, and to manufacturing from most sections", () => {
    const main = renderPage();
    const hrefs = [...main.querySelectorAll("a")].map((link) =>
      link.getAttribute("href"),
    );
    for (const href of Object.values(links.features)) {
      expect(hrefs, href).toContain(href);
    }
    const name = copy.home.tours.manufacturing;
    for (const id of ["views", "plan", "run", "know"]) {
      const section = main.querySelector<HTMLElement>(`#${id}`);
      expect(section).not.toBeNull();
      expect(
        within(section as HTMLElement).getByRole("link", { name }),
      ).toBeTruthy();
    }
  });
});
