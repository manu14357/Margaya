/**
 * Screenshots for setting up a plant: Home of a Manufacturing workspace,
 * the Settings front page, the Get started checklist, a role from a
 * template, an item import with a problem, and the workspace type in the
 * first run and in Settings → General
 * (apps/docs/core/manufacturing/how-modules-work-together.mdx,
 * set-up-a-new-plant.mdx and core/functional/choose-a-workspace-type.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. setup/home-plant switches Studio North to a
 * Manufacturing workspace for the picture and setup/settings-overview
 * switches it back, so run the section as a whole. The workspace type shots
 * each sign up a new fictional account, so Studio North is not touched.
 */

// The plant data comes from the production, inventory, purchasing and sales
// sections; capture those first on a new instance.

const API = process.env.DOCS_SHOTS_API_URL ?? "http://localhost:1337";
const CLIENT = process.env.DOCS_SHOTS_CLIENT_URL ?? "http://localhost:5173";
const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const VIEWPORT = { width: 1440, height: 900 };
const DIALOG = { selector: "[role=dialog]", pad: 0 };

/** The type Studio North had before setup/home-plant changed it. */
let originalKind = null;

async function setKind(page, workspaceId, kind) {
  const response = await page
    .context()
    .request.put(`${API}/api/workspace/${workspaceId}/kind`, {
      data: { kind },
      headers: { Origin: CLIENT },
    });
  if (!response.ok()) {
    throw new Error(`switching to ${kind} failed: ${response.status()}`);
  }
}

async function currentKind(page, workspaceId) {
  const response = await page
    .context()
    .request.get(`${API}/api/workspace/${workspaceId}/kind`, {
      headers: { Origin: CLIENT },
    });
  if (!response.ok()) throw new Error(`reading the type: ${response.status()}`);
  return (await response.json()).kind;
}

/** Swaps the press session for a new fictional account with no workspace. */
async function signUpFreshUser(page) {
  const context = page.context();
  await context.clearCookies();
  const stamp = Date.now().toString(36);
  const response = await context.request.post(`${API}/api/auth/sign-up/email`, {
    data: {
      name: "Nora Hale",
      email: `nora.hale.${stamp}@margaya.test`,
      password: "Margaya-Docs-Templates-2026!",
    },
    headers: { Origin: CLIENT },
  });
  if (!response.ok()) throw new Error(`sign-up failed: ${response.status()}`);
  await context.request.patch(`${API}/api/user/preferences`, {
    data: { theme: "light" },
    headers: { Origin: CLIENT },
  });
}

/** The dev app can be slow to load on a busy machine. */
async function waitText(page, text, timeout = 300_000) {
  await page.getByText(text).first().waitFor({ state: "visible", timeout });
}

/** One row has a unit the workspace doesn't know, so the check stops it. */
const ITEMS_CSV = [
  "number,name,kind,unit,supply,tracking",
  "BRK-1001,Mounting bracket,part,EA,make,quantity",
  "BRK-1002,Weld nut M8,part,EA,buy,quantity",
  '"PNL-2001","Side panel, powder coated",part,EA,make,quantity',
  "MAT-3001,Steel sheet 2 mm,material,SHEETS,buy,quantity",
  "FST-4001,Hex bolt M8x20,part,EA,buy,quantity",
].join("\n");

export default [
  {
    name: "setup/home-plant",
    url: (seed) => ws(seed),
    before: async (page, seed) => {
      const kind = await currentKind(page, seed.workspace.id);
      if (kind !== "manufacturing") originalKind = kind;
      await setKind(page, seed.workspace.id, "manufacturing");
    },
    prepare: async (page) => {
      await waitText(page, "Plant today");
      await page.waitForTimeout(1_500);
    },
    viewport: VIEWPORT,
  },
  {
    name: "setup/settings-overview",
    url: "/dashboard/settings",
    before: async (page, seed) => {
      // Back to the type it had; a Projects workspace would hide the apps the
      // next shots need, so that one comes back as Both.
      if (originalKind) {
        await setKind(
          page,
          seed.workspace.id,
          originalKind === "projects" ? "both" : originalKind,
        );
      }
    },
    prepare: async (page) => {
      await waitText(page, "Get started");
    },
    viewport: VIEWPORT,
  },
  {
    name: "setup/get-started",
    url: "/dashboard/settings/workspace/get-started",
    prepare: async (page) => {
      await waitText(page, "Get started");
      await page.waitForTimeout(1_000);
    },
    viewport: VIEWPORT,
  },
  {
    name: "setup/roles-templates",
    url: "/dashboard/settings/workspace/roles",
    prepare: async (page) => {
      await waitText(page, "From template");
      await page.getByRole("button", { name: "From template" }).first().click();
      await page
        .getByText("New role from a template")
        .first()
        .waitFor({ state: "visible" });
    },
    keepPointer: true,
    viewport: VIEWPORT,
  },
  {
    name: "setup/item-import-check",
    url: (seed) => `${ws(seed)}/items`,
    prepare: async (page) => {
      await waitText(page, "Guide roller, coated");
      await page.getByRole("button", { name: "More actions" }).first().click();
      await page
        .getByRole("menuitem", { name: "Import from CSV" })
        .first()
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible" });
      await dialog.getByLabel("CSV rows").fill(ITEMS_CSV);
      await dialog.getByRole("button", { name: "Check file" }).click();
      await dialog
        .getByText("was not found", { exact: false })
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
    },
    clip: DIALOG,
    viewport: { width: 1440, height: 1000 },
  },
  {
    name: "setup/onboarding-workspace-kind",
    url: "/onboarding",
    before: async (page) => signUpFreshUser(page),
    prepare: async (page) => {
      await page
        .getByRole("heading", { name: /Name your workspace/ })
        .first()
        .waitFor({ state: "visible", timeout: 300_000 });
      await page
        .getByLabel("Workspace name")
        .first()
        .fill("Harbour Fabrication");
      await page.locator("label[data-kind=manufacturing]").first().click();
    },
    viewport: { width: 1440, height: 1100 },
    clip: { selector: "main fieldset", pad: 16 },
  },
  {
    name: "setup/workspace-kind-switch",
    url: "/dashboard/settings/workspace/general",
    before: async (page) => {
      await signUpFreshUser(page);
      const request = page.context().request;
      const headers = { Origin: CLIENT };
      const created = await request.post(
        `${API}/api/auth/organization/create`,
        {
          data: {
            name: "Harbour Fabrication",
            slug: `harbour-fabrication-${Date.now().toString(36)}`,
          },
          headers,
        },
      );
      if (!created.ok()) {
        throw new Error(`creating the workspace failed: ${created.status()}`);
      }
      const workspace = await created.json();
      await request.post(`${API}/api/auth/organization/set-active`, {
        data: { organizationId: workspace.id },
        headers,
      });
      await setKind(page, workspace.id, "projects");
    },
    prepare: async (page) => {
      await waitText(page, "Workspace type");
      await page.locator("label[data-kind=manufacturing]").first().click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible" });
      await dialog
        .getByText("Turned on")
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
    },
    clip: DIALOG,
    viewport: { width: 1440, height: 1000 },
  },
];
