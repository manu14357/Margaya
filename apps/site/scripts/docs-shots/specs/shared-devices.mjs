/**
 * Screenshots for the shared devices guide
 * (apps/docs/core/manufacturing/shared-devices): the workspace settings, a
 * device's setup link, the lock screen, the PIN step and the bar a person
 * sees once they unlock.
 *
 * LOCAL DEVELOPMENT ONLY. ensureSharedDevices() turns shared devices on for
 * Studio North, gives the five demo people a PIN, and adds two devices: "Line 2
 * tablet" (limited to the Line 2 maintenance project, which it creates from
 * the Maintenance template if the wallboards section hasn't yet) and "Dock 2
 * computer". The lock screen shots turn the shot's own browser into the Line
 * 2 tablet with a new setup link each time, which replaces the device's
 * earlier credential; run the section as a whole so the settings shot shows
 * the tablet as set up.
 */

process.env.PRESS_API_URL ??= "http://127.0.0.1:1337";
process.env.PRESS_CLIENT_URL ??= "http://localhost:5173";
const { DEMO_USERS, DEMO_WORKSPACE, signIn } = await import(
  "../../press/seed-demo.mjs"
);

const PROJECT = { name: "Line 2 maintenance", slug: "LN2", icon: "Wrench" };
const TABLET = { name: "Line 2 tablet", location: "Line 2" };
const DOCK = { name: "Dock 2 computer", location: "Receiving, dock 2" };

/** Fictional PINs; none of them is an easy guess the API refuses. */
const PINS = {
  press: "482915",
  priya: "730264",
  jonas: "615038",
  theo: "907351",
  sofia: "264819",
};
const TABLET_VIEWPORT = { width: 1180, height: 820 };

let demo;

async function ensureSharedDevices() {
  if (demo) return demo;
  const sessions = {};
  for (const key of Object.keys(PINS)) {
    sessions[key] = await signIn(DEMO_USERS[key]);
  }
  const press = sessions.press;
  const workspace = (await press.get("/auth/organization/list")).find(
    (w) => w.name === DEMO_WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run scripts/press/seed-demo.mjs first");
  await press.call("POST", "/auth/organization/set-active", {
    organizationId: workspace.id,
  });

  for (const [key, session] of Object.entries(sessions)) {
    const status = await session.get("/shared-device/pin");
    if (!status.hasPin) {
      await session.call("PUT", "/shared-device/pin", { pin: PINS[key] });
    }
  }

  const projects = await press.get("/project", { workspaceId: workspace.id });
  let project = projects.find((p) => p.name === PROJECT.name);
  if (!project) {
    project = await press.call("POST", "/project", {
      ...PROJECT,
      workspaceId: workspace.id,
      template: { id: "maintenance", sampleData: true },
    });
  }

  await press.call("PUT", `/shared-device/workspace/${workspace.id}/settings`, {
    enabled: true,
    pinRequired: true,
    idleMinutes: 5,
  });
  const list = await press.get(`/shared-device/workspace/${workspace.id}`);
  const ensureDevice = async (spec, projectIds) => {
    const found = list.devices.find((device) => device.name === spec.name);
    if (found) return found;
    const added = await press.call(
      "POST",
      `/shared-device/workspace/${workspace.id}/devices`,
      { ...spec, projectIds },
    );
    return added.device ?? added;
  };
  const tablet = await ensureDevice(TABLET, [project.id]);
  const dock = await ensureDevice(DOCK, null);
  // The dock computer waits for its setup.
  await press.call("POST", `/shared-device/${dock.id}/setup-link`, {});
  demo = { press, workspaceId: workspace.id, project, tablet, dock };
  return demo;
}

/** Signs this shot's browser out and opens a new setup link for the tablet. */
async function becomeTablet(page) {
  const { press, tablet } = await ensureSharedDevices();
  const link = await press.call(
    "POST",
    `/shared-device/${tablet.id}/setup-link`,
    {},
  );
  await page.context().clearCookies();
  demo.setupPath = `/shared-device/setup#code=${encodeURIComponent(link.setupCode)}`;
}

async function setUpTablet(page) {
  await page.getByRole("button", { name: "Set up this device" }).click();
  await page
    .getByText("Who's using the device?")
    .first()
    .waitFor({ state: "visible", timeout: 60_000 });
}

async function pickPerson(page, name) {
  await page
    .getByRole("group", { name: "People" })
    .or(page.getByRole("list", { name: "People" }))
    .getByRole("button", { name: new RegExp(name) })
    .first()
    .click();
  await page
    .getByLabel("Enter your PIN")
    .waitFor({ state: "visible", timeout: 30_000 });
}

const shots = [
  {
    name: "shared-devices/lock-screen",
    before: becomeTablet,
    url: () => demo.setupPath,
    ready: "Set up this device",
    viewport: TABLET_VIEWPORT,
    prepare: setUpTablet,
  },
  {
    name: "shared-devices/pin-step",
    before: becomeTablet,
    url: () => demo.setupPath,
    ready: "Set up this device",
    viewport: TABLET_VIEWPORT,
    prepare: async (page) => {
      await setUpTablet(page);
      await pickPerson(page, "Priya Raman");
      // Three digits typed: the dots show progress, never the digits.
      for (const digit of ["7", "3", "0"]) {
        await page.getByRole("button", { name: digit, exact: true }).click();
      }
    },
  },
  {
    name: "shared-devices/person-bar",
    before: becomeTablet,
    url: () => demo.setupPath,
    ready: "Set up this device",
    viewport: TABLET_VIEWPORT,
    prepare: async (page) => {
      await setUpTablet(page);
      await pickPerson(page, "Priya Raman");
      await page.getByLabel("Enter your PIN").fill(PINS.priya);
      await page.getByRole("button", { name: "Unlock", exact: true }).click();
      await page
        .getByRole("button", { name: "Switch person and lock this device" })
        .waitFor({ state: "visible", timeout: 60_000 });
      await page
        .getByText("Requested", { exact: true })
        .first()
        .waitFor({ state: "visible", timeout: 60_000 });
    },
    clip: { x: 0, y: 0, width: 1180, height: 420 },
  },
  {
    name: "shared-devices/settings",
    before: async () => {
      await ensureSharedDevices();
    },
    url: "/dashboard/settings/workspace/shared-devices",
    ready: TABLET.name,
    clip: { x: 0, y: 0, width: 1440, height: 610 },
  },
  {
    name: "shared-devices/setup-link",
    before: async () => {
      await ensureSharedDevices();
    },
    url: "/dashboard/settings/workspace/shared-devices",
    ready: DOCK.name,
    prepare: async (page) => {
      await page
        .getByRole("button", { name: `New setup link for ${DOCK.name}` })
        .click();
      const dialog = page.getByRole("dialog");
      await dialog.waitFor({ state: "visible", timeout: 30_000 });
      // Show the address a real instance would have, not this dev port.
      await dialog
        .locator("input")
        .first()
        .evaluate((input) => {
          const url = new URL(input.value);
          input.value = `https://margaya.example.com${url.pathname}${url.hash}`;
          input.setSelectionRange(0, 0);
          input.scrollLeft = 0;
        })
        .catch(() => {});
    },
    clip: { selector: "[role=dialog]", pad: 0 },
  },
];

// Docs screenshots are light mode only.
export default shots.map((shot) => ({ themes: ["light"], ...shot }));
