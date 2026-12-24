import type { LucideIcon } from "lucide-react";
import {
  Barcode,
  CalendarRange,
  ChartLine,
  Coins,
  Factory,
  FileText,
  FolderKanban,
  GraduationCap,
  Handshake,
  Headset,
  House,
  Inbox,
  ListChecks,
  Package,
  PenTool,
  Settings,
  ShieldCheck,
  ShoppingCart,
  UserRoundCheck,
  Users,
  Warehouse,
  Wrench,
} from "lucide-react";

/**
 * The shell's global destinations: one per rail item. The context panel
 * shows only the active destination's navigation.
 */
export const SHELL_DESTINATIONS = [
  "home",
  "inbox",
  "my-work",
  "projects",
  "pages",
  "whiteboards",
  "analytics",
  "quality",
  "maintenance",
  "costing",
  "items",
  "inventory",
  "purchasing",
  "lots",
  "production",
  "scheduling",
  "planning",
  "sales",
  "service",
  "people",
  "training",
  "settings",
] as const;

export type ShellDestination = (typeof SHELL_DESTINATIONS)[number];

/**
 * Destinations that are workspace modules (`@margaya/apps`): on the rail
 * only while the module is on for the workspace and the person may read it.
 * Each key is the module's app key and the path segment of its home.
 */
export const MODULE_DESTINATIONS = [
  "quality",
  "maintenance",
  "costing",
  "items",
  "inventory",
  "purchasing",
  "lots",
  "production",
  "scheduling",
  "planning",
  "sales",
  "service",
  "people",
  "training",
] as const satisfies readonly ShellDestination[];
export type ModuleDestination = (typeof MODULE_DESTINATIONS)[number];

export function isModuleDestination(
  destination: string,
): destination is ModuleDestination {
  return (MODULE_DESTINATIONS as readonly string[]).includes(destination);
}

export type ShellDestinationMeta = {
  id: ShellDestination;
  /** Static i18n key; modules use their registry name (`apps:<key>.name`). */
  labelKey: `navigation:shell.${string}` | `apps:${string}.name`;
  icon: LucideIcon;
  /** The area hue (`styles/semantic-colors.css`) for the icon and its pill. */
  color: `var(--area-${string})`;
};

export const DESTINATION_META: Record<ShellDestination, ShellDestinationMeta> =
  {
    home: {
      id: "home",
      labelKey: "navigation:shell.home",
      icon: House,
      color: "var(--area-home)",
    },
    inbox: {
      id: "inbox",
      labelKey: "navigation:shell.inbox",
      icon: Inbox,
      color: "var(--area-inbox)",
    },
    "my-work": {
      id: "my-work",
      labelKey: "navigation:shell.myWork",
      icon: UserRoundCheck,
      color: "var(--area-work)",
    },
    projects: {
      id: "projects",
      labelKey: "navigation:shell.projects",
      icon: FolderKanban,
      color: "var(--area-projects)",
    },
    pages: {
      id: "pages",
      labelKey: "navigation:shell.pages",
      icon: FileText,
      color: "var(--area-pages)",
    },
    whiteboards: {
      id: "whiteboards",
      labelKey: "navigation:shell.whiteboards",
      icon: PenTool,
      color: "var(--area-whiteboards)",
    },
    analytics: {
      id: "analytics",
      labelKey: "navigation:shell.analytics",
      icon: ChartLine,
      color: "var(--area-analytics)",
    },
    quality: {
      id: "quality",
      labelKey: "apps:quality.name",
      icon: ShieldCheck,
      color: "var(--area-quality)",
    },
    maintenance: {
      id: "maintenance",
      labelKey: "navigation:shell.maintenance",
      icon: Wrench,
      color: "var(--area-maintenance)",
    },
    costing: {
      id: "costing",
      labelKey: "apps:costing.name",
      icon: Coins,
      color: "var(--area-costing)",
    },
    items: {
      id: "items",
      labelKey: "apps:items.name",
      icon: Package,
      color: "var(--area-items)",
    },
    inventory: {
      id: "inventory",
      labelKey: "apps:inventory.name",
      icon: Warehouse,
      color: "var(--area-inventory)",
    },
    purchasing: {
      id: "purchasing",
      labelKey: "apps:purchasing.name",
      icon: ShoppingCart,
      color: "var(--area-purchasing)",
    },
    lots: {
      id: "lots",
      labelKey: "apps:lots.name",
      icon: Barcode,
      color: "var(--area-lots)",
    },
    production: {
      id: "production",
      labelKey: "apps:production.name",
      icon: Factory,
      color: "var(--area-production)",
    },
    scheduling: {
      id: "scheduling",
      labelKey: "apps:scheduling.name",
      icon: CalendarRange,
      color: "var(--area-scheduling)",
    },
    planning: {
      id: "planning",
      labelKey: "apps:planning.name",
      icon: ListChecks,
      color: "var(--area-planning)",
    },
    sales: {
      id: "sales",
      labelKey: "apps:sales.name",
      icon: Handshake,
      color: "var(--area-sales)",
    },
    service: {
      id: "service",
      labelKey: "apps:service.name",
      icon: Headset,
      color: "var(--area-service)",
    },
    people: {
      id: "people",
      labelKey: "apps:people.name",
      icon: Users,
      color: "var(--area-people)",
    },
    training: {
      id: "training",
      labelKey: "apps:training.name",
      icon: GraduationCap,
      color: "var(--area-people)",
    },
    settings: {
      id: "settings",
      labelKey: "navigation:shell.settings",
      icon: Settings,
      color: "var(--area-settings)",
    },
  };

const READING_APPS = ["purchasing", "sales", "lots", "inventory"] as const;

/**
 * The destination a pathname belongs to. Unknown paths belong to Home. A
 * document being read belongs to the app its draft is for (`?app=`).
 */
export function resolveDestination(
  pathname: string,
  app?: unknown,
): ShellDestination {
  if (pathname.startsWith("/dashboard/settings")) return "settings";
  if (pathname.startsWith("/dashboard/invitations")) return "home";

  const rest = pathname.match(/^\/dashboard\/workspace\/[^/]+\/?(.*)$/)?.[1];
  if (rest === undefined) return "home";

  const [first = "", , third = ""] = rest.split("/");
  switch (first) {
    case "":
    case "stickies":
      return "home";
    case "inbox":
      return "inbox";
    case "my-work":
    case "drafts":
    case "agents":
      return "my-work";
    case "analytics":
      return "analytics";
    case "whiteboards":
      return "whiteboards";
    case "page-collections":
      return "pages";
    case "members":
      return "settings";
    case "project":
      if (third === "pages") return "pages";
      return third === "whiteboards" ? "whiteboards" : "projects";
    case "projects":
    case "views":
    case "assets":
    case "archives":
    case "search":
      return "projects";
    // Each module is a destination of its own.
    case "quality":
      return "quality";
    case "maintenance":
      return "maintenance";
    case "costing":
      return "costing";
    case "items":
    // The workspace file library holds items' drawings and models.
    case "files":
    case "configurator": // Configurator and engineering, under Items.
      return "items";
    case "inventory":
      return "inventory";
    case "purchasing":
      return "purchasing";
    case "lots":
      return "lots";
    case "production":
      return "production";
    case "scheduling":
      return "scheduling";
    case "planning":
      return "planning";
    case "sales":
      return "sales";
    case "service":
      return "service";
    case "people":
      return "people";
    case "training":
      return "training";
    case "read-document":
      return READING_APPS.find((one) => one === app) ?? "home";
    default:
      return "home";
  }
}

/** The landing path of a destination that has a page of its own. */
export function destinationPath(
  destination: Exclude<ShellDestination, "pages">,
  workspaceId: string,
): string {
  const base = `/dashboard/workspace/${workspaceId}`;
  switch (destination) {
    case "home":
      return base;
    case "inbox":
      return `${base}/inbox`;
    case "my-work":
      return `${base}/my-work`;
    case "projects":
      return `${base}/projects`;
    case "analytics":
      return `${base}/analytics`;
    case "whiteboards":
      return `${base}/whiteboards`;
    case "quality":
    case "maintenance":
    case "costing":
    case "items":
    case "inventory":
    case "purchasing":
    case "lots":
    case "production":
    case "scheduling":
    case "planning":
    case "sales":
    case "service":
    case "people":
    case "training":
      return `${base}/${destination}`;
    case "settings":
      return "/dashboard/settings";
  }
}

/** The project id in a workspace pathname, if any. */
export function projectIdFromPath(pathname: string): string | undefined {
  return pathname.match(/\/project\/([^/]+)/)?.[1];
}

/**
 * From this viewport width the 64px rail stays on screen (the context panel
 * opens beside it as a drawer); below it the bottom tab bar and the drawer's
 * own destination grid take over. Tailwind classes use `min-[520px]:` /
 * `max-[519px]:` to match.
 */
export const RAIL_BREAKPOINT = 520;
