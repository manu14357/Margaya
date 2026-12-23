import {
  areaOfResource,
  PERMISSION_AREAS,
  type PermissionArea,
  statement,
} from "@margaya/permissions";

// What the roles editor and the permission matrix list: every action of the
// vocabulary plus anything a stored role holds, grouped by area, narrowed to
// the apps that are on (unless "Show all") and to a search.

export type CatalogAction = {
  action: string;
  label: string;
  description: string;
};

export type CatalogResource = {
  resource: string;
  label: string;
  actions: CatalogAction[];
};

export type CatalogArea = {
  area: PermissionArea;
  resources: CatalogResource[];
};

export type CatalogLabels = {
  resource: (resource: string) => string;
  action: (resource: string, action: string) => string;
  description: (resource: string, action: string) => string;
};

export type CatalogOptions = {
  /** Resources never shown (Teams are off). */
  hidden: ReadonlySet<string>;
  /** Stored grants to show even when the vocabulary lacks them. */
  extra?: readonly Partial<Record<string, readonly string[]>>[];
  /** Apps that are on; null shows every resource. */
  enabledApps: ReadonlySet<string> | null;
  /** Show resources of apps that are off too. */
  showAll?: boolean;
  search?: string;
  labels: CatalogLabels;
};

/** Whether the resource's app (any of them) is on, or it needs none. */
export function resourceShown(
  resource: string,
  enabledApps: ReadonlySet<string> | null,
): boolean {
  if (!enabledApps) return true;
  const { apps } = areaOfResource(resource);
  return apps.length === 0 || apps.some((app) => enabledApps.has(app));
}

export function buildCatalog(options: CatalogOptions): CatalogArea[] {
  const known = statement as Record<string, readonly string[]>;
  const actions = new Map<string, Set<string>>();
  const add = (resource: string, list: readonly string[] | undefined) => {
    if (options.hidden.has(resource)) return;
    const set = actions.get(resource) ?? new Set<string>();
    for (const action of list ?? []) set.add(action);
    actions.set(resource, set);
  };
  for (const resource of Object.keys(known)) add(resource, known[resource]);
  for (const grants of options.extra ?? [])
    for (const [resource, list] of Object.entries(grants)) add(resource, list);

  const query = (options.search ?? "").trim().toLowerCase();
  const { labels } = options;
  const byArea = new Map<PermissionArea, CatalogResource[]>();
  for (const [resource, set] of actions) {
    if (set.size === 0) continue;
    if (!options.showAll && !resourceShown(resource, options.enabledApps))
      continue;
    const label = labels.resource(resource);
    const resourceMatches = !query || label.toLowerCase().includes(query);
    const rows = [...set]
      .map((action) => ({
        action,
        label: labels.action(resource, action),
        description: labels.description(resource, action),
      }))
      .filter(
        (row) =>
          resourceMatches ||
          row.label.toLowerCase().includes(query) ||
          row.description.toLowerCase().includes(query) ||
          `${resource}:${row.action}`.includes(query),
      );
    if (rows.length === 0) continue;
    const { area } = areaOfResource(resource);
    const list = byArea.get(area) ?? [];
    list.push({ resource, label, actions: rows });
    byArea.set(area, list);
  }
  return PERMISSION_AREAS.flatMap((area) => {
    const resources = byArea.get(area);
    return resources ? [{ area, resources }] : [];
  });
}

/** Every resource:action pair of an area, for "All in this group". */
export function areaPairs(area: CatalogArea): [string, string][] {
  return area.resources.flatMap(({ resource, actions }) =>
    actions.map(({ action }) => [resource, action] as [string, string]),
  );
}

export type MatrixRole = {
  name: string;
  label: string;
  permissions: Partial<Record<string, readonly string[]>>;
};

function csvCell(value: string): string {
  // Spreadsheet apps run a cell that starts with these as a formula.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

/** The matrix as CSV: one row per action, one column per role. */
export function matrixCsv(input: {
  areas: CatalogArea[];
  roles: MatrixRole[];
  headers: { area: string; resource: string; permission: string };
  areaLabel: (area: PermissionArea) => string;
  yes: string;
  no: string;
}): string {
  const lines = [
    [
      input.headers.area,
      input.headers.resource,
      input.headers.permission,
      "id",
      ...input.roles.map((role) => role.label),
    ],
  ];
  for (const area of input.areas)
    for (const resource of area.resources)
      for (const action of resource.actions)
        lines.push([
          input.areaLabel(area.area),
          resource.label,
          action.label,
          `${resource.resource}:${action.action}`,
          ...input.roles.map((role) =>
            role.permissions[resource.resource]?.includes(action.action)
              ? input.yes
              : input.no,
          ),
        ]);
  return `${lines.map((line) => line.map(csvCell).join(",")).join("\r\n")}\r\n`;
}
