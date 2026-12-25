/**
 * Screenshots of putting things right afterwards: a credit from a supplier
 * and what is left to pay, approving a bill alone, and work that nobody
 * reported (apps/docs/core/manufacturing/purchasing.mdx and
 * production-floor.mdx), plus the note a page shows when it could not
 * refresh (apps/docs/core/functional/find-your-way-around.mdx).
 *
 * LOCAL DEVELOPMENT ONLY. Uses the demo company (run pnpm db:seed first),
 * which has shipped returns, approved bills and orders in work. The first
 * run enters two credits and, in the owner's own small workspace, one bill;
 * later runs find them. The dialogs are filled for the picture and never
 * sent.
 */

import { API_URL, CLIENT_URL, signIn } from "../../press/seed-demo.mjs";

const { PASSWORD, PEOPLE, WORKSPACE } = await import(
  "../../../../../scripts/seed/company.mjs"
);

const VIEWPORT = { width: 1440, height: 900 };
const DIALOG = { selector: "[role=dialog]", pad: 0 };
const demo = await ensureCredits();
const alone = await ensureOwnBill();

const ws = (seed) => `/dashboard/workspace/${seed.workspace.id}`;
const demoScreen = (name, path, ready, more = {}) => ({
  name,
  account: "demo:elena",
  url: (seed) => `${ws(seed)}/${path}`,
  ready,
  viewport: VIEWPORT,
  ...more,
});
const click = (page, role, name) =>
  page.getByRole(role, { name }).first().click();
const dialogOf = (page) => page.getByRole("dialog").last();

/** A date and time in the picker's own form, some days ago. */
const at = (days, time) => {
  const day = new Date(Date.now() - days * 86_400_000);
  const two = (value) => String(value).padStart(2, "0");
  return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}T${time}`;
};

export default [
  demoScreen("purchasing/bills", "purchasing?tab=bills", /^SCR-/),
  demoScreen(
    "purchasing/credit-page",
    `purchasing/bills/${demo.credit}`,
    /^SCR-/,
  ),
  demoScreen(
    "purchasing/bill-with-credit",
    `purchasing/bills/${demo.creditedBill}`,
    "Left to pay",
  ),
  demoScreen(
    "purchasing/enter-credit",
    `purchasing/bills/${demo.openBill}`,
    "Merrow Metals",
    {
      prepare: async (page) => {
        await click(page, "button", "More actions");
        await click(page, "menuitem", "Enter credit");
        await dialogOf(page)
          .getByLabel("Supplier's credit number")
          .fill("MM-C-118");
      },
      clip: DIALOG,
    },
  ),
  {
    name: "purchasing/approve-alone",
    account: "owner",
    url: `/dashboard/workspace/${alone.workspace}/purchasing/bills/${alone.bill}`,
    ready: "Approve",
    viewport: VIEWPORT,
    prepare: async (page) => {
      await click(page, "button", "Approve");
      await dialogOf(page).waitFor();
    },
    clip: DIALOG,
  },
  demoScreen(
    "production/enter-earlier-work",
    `production/orders/${demo.order}?view=operations`,
    "Mill the blades",
    {
      prepare: async (page) => {
        await page
          .getByRole("button", { name: /Mill the blades/ })
          .last()
          .click();
        await click(page, "menuitem", "Enter earlier work");
        const dialog = dialogOf(page);
        await dialog.getByLabel("Who did it").click();
        await click(page, "option", "Amara Diallo");
        await dialog.getByLabel("From", { exact: true }).fill(at(1, "13:00"));
        await dialog.getByLabel("To", { exact: true }).fill(at(1, "15:30"));
        await dialog.getByLabel(/^Good/).first().fill("4");
      },
      clip: DIALOG,
    },
  ),
  demoScreen("getting-around/could-not-refresh", "production", /^WO-/, {
    // The list is there; somebody changes an order, and the refresh that
    // follows meets a server that fails.
    prepare: async (page, seed) => {
      await page.route("**/api/production/**", (route) =>
        route.fulfill({ status: 503, body: "Service unavailable" }),
      );
      // Not through the page, so the route above leaves it alone.
      const changed = await page
        .context()
        .request.patch(
          `${API_URL}/api/production/${seed.workspace.id}/orders/${demo.order}`,
          {
            data: {
              notes: `Keep the first piece. ${new Date().toISOString()}`,
            },
            headers: { Origin: CLIENT_URL },
          },
        );
      if (!changed.ok()) throw new Error(`order: ${changed.status()}`);
      await page
        .getByText("Could not refresh. What you see may be out of date.")
        .waitFor({ timeout: 60_000 });
    },
  }),
];

async function demoSession(name) {
  return signIn({ ...PEOPLE[name], password: PASSWORD });
}

/** One credit for a shipped return and one approved credit for a bill. */
async function ensureCredits() {
  const [elena, omar] = [await demoSession("elena"), await demoSession("omar")];
  const workspace = (await elena.get("/auth/organization/list")).find(
    (entry) => entry.name === WORKSPACE.name,
  );
  if (!workspace) throw new Error("Run pnpm db:seed first");
  const id = workspace.id;
  const root = `/finance/workspace/${id}/bills`;
  const { bills } = await elena.get(root, { limit: "100" });
  const { returns } = await elena.get(`/purchasing/${id}/returns`, {});
  const shipped = returns.find((entry) => entry.status === "shipped");
  const byNumber = (reference) =>
    bills.find((entry) => entry.supplierReference === reference);

  const credited = bills.find((entry) => entry.number === "BILL-00006");
  if (!byNumber("CN-1184")) {
    const lines = (await elena.get(`${root}/${credited.id}`)).lines;
    const credit = await omar.call("POST", root, {
      kind: "credit",
      supplierId: credited.supplierId,
      creditedBillId: credited.id,
      supplierReference: "CN-1184",
      lines: [
        {
          orderLineId: lines[0].orderLineId,
          description: "Price agreed on the phone",
          creditReason: "price",
          quantity: lines[0].quantity,
          unitPrice: "0.05",
        },
      ],
    });
    await omar.call("POST", `${root}/${credit.id}/match`, {});
    await elena.call("POST", `${root}/${credit.id}/approve`, {
      overrideReason: "Agreed with the supplier on the phone",
    });
  }
  const credit =
    byNumber("CN-2193") ??
    (await omar.call("POST", root, {
      kind: "credit",
      supplierId: shipped.supplierId ?? shipped.supplier.id,
      supplierReturnId: shipped.id,
      supplierReference: "CN-2193",
    }));

  const { orders } = await elena.get(`/production/${id}/orders`, {
    status: "in_progress",
  });
  const order = orders.find((entry) => entry.number === "WO-00041");
  return {
    credit: credit.id,
    creditedBill: credited.id,
    openBill: bills.find((entry) => entry.number === "BILL-00004").id,
    order: order.id,
  };
}

/** A matched bill in a workspace where nobody else can approve it. */
async function ensureOwnBill() {
  const owner = await signIn({
    email: "owner@margaya.test",
    password: "Margaya-Owner-2026!",
  });
  const [workspace] = await owner.get("/auth/organization/list");
  const id = workspace.id;
  for (const app of ["items", "purchasing"]) {
    await owner.call("PUT", `/workspace/${id}/apps/${app}`, { enabled: true });
  }
  const root = `/finance/workspace/${id}/bills`;
  const { bills } = await owner.get(root, { limit: "100" });
  if (bills[0]) return { workspace: id, bill: bills[0].id };
  const supplier = await owner.call("POST", `/purchasing/${id}/suppliers`, {
    name: "Brightwell Industrial Supply",
  });
  const bill = await owner.call("POST", root, {
    supplierId: supplier.id,
    supplierReference: "BW-20931",
    lines: [
      {
        description: "Cutting oil, 20 l drum",
        quantity: "4",
        unitPrice: "61.50",
      },
    ],
  });
  await owner.call("POST", `${root}/${bill.id}/match`, {});
  return { workspace: id, bill: bill.id };
}
