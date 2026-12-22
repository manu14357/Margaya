// The workspace-wide routes an agent's run key may call for the apps'
// records. A run key is limited to its projects, and records such as a
// purchase order belong to none, so these are named one by one; every other
// workspace-wide route stays refused. This is the second bar after the rights
// (rights.ts): there is no pattern here for releasing, approving, confirming,
// sending, receiving, posting, closing, cancelling or paying.

const ID = "[^/]+";

const READS = [
  `/api/items/workspace/${ID}`,
  `/api/items/item/${ID}(?:/bom)?`,
  `/api/inventory/${ID}/stock(?:/items/${ID})?`,
  `/api/lots/${ID}/lots(?:/${ID})?`,
  `/api/production/${ID}/orders(?:/${ID})?`,
  `/api/purchasing/${ID}/(?:orders|suppliers|rfqs|quotes)(?:/${ID})?`,
  `/api/sales/${ID}/(?:orders|quotes)(?:/${ID})?`,
  `/api/customers/${ID}/customers(?:/${ID})?`,
  `/api/service/${ID}/(?:jobs|units)(?:/${ID})?`,
  `/api/maintenance/workspace/${ID}/(?:orders|work-centers)`,
  `/api/maintenance/(?:orders|work-centers)/${ID}`,
  `/api/quality/workspace/${ID}/(?:issues|inspection-lots)`,
  `/api/quality/(?:issue|inspection-lot)/${ID}`,
  `/api/planning/${ID}/(?:actions|grid|delivery|items/${ID}/build)`,
  `/api/scheduling/${ID}/plan(?:/operations/${ID})?`,
  `/api/workspace/${ID}/records/${ID}/${ID}/(?:history|tasks|comments)`,
];

const WRITES: Record<string, string[]> = {
  POST: [
    `/api/production/${ID}/orders`,
    `/api/purchasing/${ID}/orders(?:/${ID}/lines)?`,
    `/api/sales/${ID}/quotes(?:/${ID}/lines)?`,
    `/api/service/${ID}/jobs`,
    "/api/maintenance/orders",
    `/api/quality/workspace/${ID}/issues`,
    `/api/quality/issue/${ID}/lines`,
    `/api/workspace/${ID}/records/${ID}/${ID}/(?:tasks|comments)`,
  ],
  PATCH: [
    `/api/production/${ID}/orders/${ID}`,
    `/api/purchasing/${ID}/orders/${ID}`,
    `/api/sales/${ID}/(?:orders|quotes)/${ID}`,
    `/api/service/${ID}/jobs/${ID}`,
    `/api/maintenance/orders/${ID}`,
    `/api/quality/issue/${ID}`,
  ],
  // Only to take back what the agent itself added.
  DELETE: [
    `/api/purchasing/${ID}/orders/${ID}/lines/${ID}`,
    `/api/sales/${ID}/quotes/${ID}/lines/${ID}`,
    `/api/quality/issue/${ID}(?:/lines/${ID})?`,
    `/api/workspace/${ID}/records/${ID}/${ID}/(?:tasks|comments)/${ID}`,
  ],
};

const compile = (paths: readonly string[]) =>
  new RegExp(`^(?:${paths.join("|")})/?$`);

const ROUTES: Record<string, RegExp> = {
  GET: compile(READS),
  ...Object.fromEntries(
    Object.entries(WRITES).map(([method, paths]) => [method, compile(paths)]),
  ),
};

export function agentRecordRouteAllowed(method: string, path: string) {
  return ROUTES[method.toUpperCase()]?.test(path) ?? false;
}
