import type { Page } from "@playwright/test";
import { expect, test } from "../../fixtures";
import {
  brokenEntries,
  fetchStatuses,
  isDocsPath,
  toLocalPath,
} from "../../helpers/docs-site";

// Opt-in docs-site project: E2E_DOCS_SITE=1 pnpm e2e --project=docs-site

const GITHUB_URL = "https://github.com/manu14357/Margaya";

// `next dev` compiles each route on first request, which can take a minute.
test.describe.configure({ timeout: 180_000 });
test.use({ navigationTimeout: 150_000 });

/** Hrefs in the header (Features menu opened) and the footer. */
async function navigationAndFooterLinks(page: Page) {
  const header = page.getByRole("banner");
  await header.getByRole("button", { name: "Features" }).click();
  await expect(
    header.getByRole("link", { name: /^Manufacturing/ }),
  ).toBeVisible();
  const hrefs = [
    ...(await header
      .locator("a[href]")
      .evaluateAll((anchors) =>
        anchors.map((a) => a.getAttribute("href") ?? ""),
      )),
    ...(await page
      .getByRole("contentinfo")
      .locator("a[href]")
      .evaluateAll((anchors) =>
        anchors.map((a) => a.getAttribute("href") ?? ""),
      )),
  ];
  return hrefs;
}

test.describe("landing page", () => {
  test("renders the hero, calls to action, navigation and footer", async ({
    page,
  }) => {
    const response = await page.goto("/");
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle("Margaya - Plan the work, ship the work.");

    const header = page.getByRole("banner");
    await expect(
      header.getByRole("link", { name: "Margaya home" }),
    ).toBeVisible();
    const nav = header.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("button", { name: "Features" })).toBeVisible();
    await expect(nav.getByRole("link", { name: "Docs" })).toHaveAttribute(
      "href",
      "/docs/core",
    );
    // There is no hosted service: no pricing page and no Sign in.
    await expect(nav.getByRole("link", { name: "Pricing" })).toHaveCount(0);
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveCount(0);
    await expect(
      header.getByRole("link", { name: "Get started" }),
    ).toHaveAttribute("href", "/docs/core/installation");

    const main = page.getByRole("main");
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(
      /^Plan the work\./,
    );
    await expect(
      main.getByRole("link", { name: "Self-host", exact: true }),
    ).toHaveAttribute("href", "/docs/core/installation");
    await expect(main.getByText(/Margaya Cloud|free trial/i)).toHaveCount(0);

    const footer = page.getByRole("contentinfo");
    await expect(
      footer.getByRole("link", { name: "Margaya home" }),
    ).toBeVisible();
    for (const name of [
      "Plan",
      "Manufacturing",
      "Documentation",
      "Guides",
      "Press kit",
      "Privacy",
      "Terms",
    ]) {
      await expect(
        footer.getByRole("link", { name, exact: true }),
      ).toBeVisible();
    }
    await expect(
      footer.getByRole("link", { name: /^Commercial licence/ }),
    ).toHaveAttribute("href", `${GITHUB_URL}/blob/main/COMMERCIAL.md`);
  });

  test("each story covers projects and the plant, and leads to a tour", async ({
    page,
  }) => {
    await page.goto("/");
    for (const id of ["views", "plan", "run", "know"]) {
      const section = page.locator(`main section#${id}`);
      await expect(
        section.getByRole("link", { name: "More on manufacturing" }),
      ).toHaveAttribute("href", "/features/manufacturing");
    }
    // Manufacturing is part of the page, not a section of its own.
    await expect(page.locator("#manufacturing")).toHaveCount(0);
    await expect(
      page.getByRole("tab", { name: "Machine schedule" }),
    ).toBeVisible();
  });

  test("Get started opens the self-host guide", async ({ page }) => {
    await page.goto("/");
    await page
      .getByRole("banner")
      .getByRole("link", { name: "Get started" })
      .click();
    await expect(page).toHaveURL(/\/docs\/core\/installation$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      /install/i,
      { timeout: 90_000 },
    );
  });

  test("internal navigation, tour and footer links outside the docs resolve", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const tours = await page
      .getByRole("main")
      .locator('a[href*="/features/"]')
      .evaluateAll((anchors) =>
        anchors.map((a) => a.getAttribute("href") ?? ""),
      );
    const targets = [...(await navigationAndFooterLinks(page)), ...tours]
      .map(toLocalPath)
      .filter((value): value is string => value !== null && !isDocsPath(value));
    expect(targets).toEqual(
      expect.arrayContaining([
        "/",
        "/features/manufacturing",
        "/guides",
        "/press",
      ]),
    );
    const statuses = await fetchStatuses(request, targets);
    expect(brokenEntries(statuses)).toEqual([]);
  });

  test("documentation links in the hero, navigation and footer resolve", async ({
    page,
    request,
  }) => {
    await page.goto("/");
    const docsLinks = [
      ...(await navigationAndFooterLinks(page)),
      ...(await page
        .getByRole("main")
        .locator('a[href^="/docs"]')
        .evaluateAll((anchors) =>
          anchors.map((a) => a.getAttribute("href") ?? ""),
        )),
    ]
      .map(toLocalPath)
      .filter((value): value is string => value !== null && isDocsPath(value));
    expect(docsLinks).toEqual(
      expect.arrayContaining(["/docs/core", "/docs/core/installation"]),
    );
    const statuses = await fetchStatuses(request, docsLinks);
    expect(brokenEntries(statuses)).toEqual([]);
  });
});

test.describe("marketing pages", () => {
  const pages = [
    { path: "/press", title: "Press kit | Margaya", h1: "Margaya press kit" },
    {
      path: "/guides",
      title: "Guides | Margaya",
      h1: "Straight answers about project tools",
    },
    {
      path: "/privacy",
      title: "Privacy Policy | Margaya",
      h1: "Privacy Policy",
    },
    {
      path: "/terms",
      title: "Terms of Service | Margaya",
      h1: "Terms of Service",
    },
  ];

  for (const entry of pages) {
    test(`${entry.path} renders inside the site chrome`, async ({ page }) => {
      const response = await page.goto(entry.path);
      expect(response?.status()).toBe(200);
      await expect(page).toHaveTitle(entry.title);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(
        entry.h1,
      );
      await expect(
        page.getByRole("banner").getByRole("link", { name: "Margaya home" }),
      ).toBeVisible();
      await expect(page.getByRole("contentinfo")).toBeVisible();
    });
  }

  test("/pricing is gone: there is no hosted service", async ({ page }) => {
    const response = await page.goto("/pricing");
    expect(response?.status()).toBe(404);
  });

  test("the guides index opens a guide", async ({ page }) => {
    await page.goto("/guides");
    const guide = page.locator('main a[href^="/guides/"]').first();
    const href = await guide.getAttribute("href");
    await guide.click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
      timeout: 90_000,
    });
  });

  test("the press kit shows logos that load", async ({ page }) => {
    await page.goto("/press");
    for (const name of [
      "Dark Margaya logo on a light background",
      "Light Margaya logo on a dark background",
      "Margaya app icon",
    ]) {
      const image = page
        .getByRole("main")
        .getByRole("img", { name, exact: true });
      await expect(image).toBeVisible();
      await expect
        .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
        .toBeGreaterThan(0);
    }
  });

  test("the press kit download and product screenshots exist", async ({
    page,
    request,
  }) => {
    await page.goto("/press");
    const assets = await page
      .getByRole("main")
      .locator("a[download], img[src]")
      .evaluateAll((elements) =>
        elements.map(
          (el) => el.getAttribute("href") ?? el.getAttribute("src") ?? "",
        ),
      );
    const statuses = await fetchStatuses(
      request,
      assets
        .map(toLocalPath)
        .filter((value): value is string => value !== null),
    );
    expect(brokenEntries(statuses)).toEqual([]);
  });
});

test.describe("mobile viewport", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the hamburger menu opens, navigates and closes", async ({ page }) => {
    await page.goto("/");
    const header = page.getByRole("banner");
    // The desktop navigation collapses into the menu button.
    await expect(header.getByRole("button", { name: "Features" })).toBeHidden();
    await header.getByRole("button", { name: "Open menu" }).click();
    const menu = header.getByRole("navigation", { name: "Menu" });
    for (const name of ["Plan", "Manufacturing", "Docs", "Download"]) {
      await expect(
        menu.getByRole("link", { name, exact: true }).first(),
      ).toBeVisible();
    }
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveCount(0);

    await header.getByRole("button", { name: "Close menu" }).click();
    await expect(menu).toBeHidden();

    await header.getByRole("button", { name: "Open menu" }).click();
    await menu
      .getByRole("link", { name: "Manufacturing", exact: true })
      .click();
    await expect(page).toHaveURL(/\/features\/manufacturing$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
      timeout: 90_000,
    });
  });

  for (const path of ["/", "/features/manufacturing", "/press", "/guides"]) {
    test(`${path} fits the viewport without horizontal scrolling`, async ({
      page,
    }) => {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible({
        timeout: 90_000,
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
    });
  }
});

test.describe("color scheme", () => {
  for (const scheme of ["dark", "light"] as const) {
    test.describe(`${scheme} preference`, () => {
      test.use({ colorScheme: scheme });

      test(`the System theme follows a ${scheme} preference`, async ({
        page,
      }) => {
        // Unset means light: the site follows the system once a visitor picks it.
        await page.addInitScript(() => {
          localStorage.setItem("margaya-site-theme", "system");
        });
        await page.goto("/");
        const html = page.locator("html");
        if (scheme === "dark") {
          await expect(html).toHaveClass(/\bdark\b/);
        } else {
          await expect(html).not.toHaveClass(/\bdark\b/);
        }
        await expect(html).toHaveCSS("color-scheme", scheme);

        // Text stays readable: foreground and background differ in lightness.
        const [background, foreground] = await page.evaluate(() => {
          // Computed colors may be oklch() or lab(); a canvas converts to sRGB.
          const context = document.createElement("canvas").getContext("2d");
          const luminance = (color: string) => {
            if (!context) return Number.NaN;
            context.clearRect(0, 0, 1, 1);
            context.fillStyle = color;
            context.fillRect(0, 0, 1, 1);
            const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
            return 0.2126 * r + 0.7152 * g + 0.0722 * b;
          };
          const main = document.querySelector("main") ?? document.body;
          // The page's colour is on the nearest ancestor that paints one.
          const transparent = "rgba(0, 0, 0, 0)";
          let painted: Element | null = main;
          while (
            painted &&
            getComputedStyle(painted).backgroundColor === transparent
          ) {
            painted = painted.parentElement;
          }
          return [
            luminance(
              getComputedStyle(painted ?? document.body).backgroundColor,
            ),
            luminance(getComputedStyle(main).color),
          ];
        });
        if (scheme === "dark") {
          expect(background).toBeLessThan(80);
          expect(foreground).toBeGreaterThan(160);
        } else {
          expect(background).toBeGreaterThan(200);
          expect(foreground).toBeLessThan(100);
        }
      });
    });
  }
});
