import type { AppKey } from "@margaya/apps";
import type { TFunction } from "i18next";
import {
  Barcode,
  CalendarRange,
  Coins,
  Factory,
  GraduationCap,
  Handshake,
  Headset,
  ListChecks,
  type LucideIcon,
  Package,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Users,
  Warehouse,
  Wrench,
} from "lucide-react";

// What each module's intro card says, with static i18n keys. Step keys are
// the API's (GET /workspace/{id}/apps/{appKey}/setup); `tab` is the page tab
// where that step is done.

export type IntroModule =
  | "quality"
  | "maintenance"
  | "costing"
  | "items"
  | "inventory"
  | "purchasing"
  | "lots"
  | "production"
  | "scheduling"
  | "sales"
  | "service"
  | "people"
  | "planning"
  | "training"
  | "configurator";

/**
 * The app whose switch and read permission an intro follows: its own, or,
 * for a page under an app (the Configurator, under Items), that app's.
 */
export function introApp(module: IntroModule): AppKey {
  return module === "configurator" ? "items" : module;
}

export type IntroContent = {
  icon: LucideIcon;
  title: string;
  description: string;
  steps: Record<string, { label: string; tab?: string }>;
};

export function introContent(t: TFunction, module: IntroModule): IntroContent {
  switch (module) {
    case "quality":
      return {
        icon: ShieldCheck,
        title: t("moduleIntro:modules.quality.title"),
        description: t("moduleIntro:modules.quality.description"),
        steps: {
          issueType: {
            label: t("setupChecklist:steps.quality.issueType"),
            tab: "settings",
          },
          firstIssue: {
            label: t("setupChecklist:steps.quality.firstIssue"),
            tab: "issues",
          },
          firstGauge: {
            label: t("setupChecklist:steps.quality.firstGauge"),
            tab: "gauges",
          },
        },
      };
    case "maintenance":
      return {
        icon: Wrench,
        title: t("moduleIntro:modules.maintenance.title"),
        description: t("moduleIntro:modules.maintenance.description"),
        steps: {
          workCenter: {
            label: t("setupChecklist:steps.maintenance.workCenter"),
            tab: "workCenters",
          },
          failureMode: {
            label: t("setupChecklist:steps.maintenance.failureMode"),
            tab: "failureModes",
          },
          firstOrder: {
            label: t("setupChecklist:steps.maintenance.firstOrder"),
            tab: "orders",
          },
          preventivePlan: {
            label: t("setupChecklist:steps.maintenance.preventivePlan"),
            tab: "plans",
          },
        },
      };
    case "costing":
      return {
        icon: Coins,
        title: t("moduleIntro:modules.costing.title"),
        description: t("moduleIntro:modules.costing.description"),
        steps: {
          rate: { label: t("setupChecklist:steps.costing.rate"), tab: "rates" },
          budget: {
            label: t("setupChecklist:steps.costing.budget"),
            tab: "projects",
          },
          lockDate: {
            label: t("setupChecklist:steps.costing.lockDate"),
            tab: "settings",
          },
        },
      };
    case "items":
      return {
        icon: Package,
        title: t("moduleIntro:modules.items.title"),
        description: t("moduleIntro:modules.items.description"),
        steps: {
          category: {
            label: t("setupChecklist:steps.items.category"),
            tab: "categories",
          },
          firstItem: {
            label: t("setupChecklist:steps.items.firstItem"),
            tab: "items",
          },
          // A method is made on an item's page; the list is where to pick one.
          method: {
            label: t("setupChecklist:steps.items.method"),
            tab: "items",
          },
        },
      };
    case "inventory":
      return {
        icon: Warehouse,
        title: t("moduleIntro:modules.inventory.title"),
        description: t("moduleIntro:modules.inventory.description"),
        steps: {
          location: {
            label: t("setupChecklist:steps.inventory.location"),
            tab: "locations",
          },
          openingStock: {
            label: t("setupChecklist:steps.inventory.openingStock"),
            tab: "stock",
          },
          firstCount: {
            label: t("setupChecklist:steps.inventory.firstCount"),
            tab: "counts",
          },
        },
      };
    case "purchasing":
      return {
        icon: ShoppingCart,
        title: t("moduleIntro:modules.purchasing.title"),
        description: t("moduleIntro:modules.purchasing.description"),
        steps: {
          supplier: {
            label: t("setupChecklist:steps.purchasing.supplier"),
            tab: "suppliers",
          },
          // Supplier items are added on the supplier's page.
          supplierItem: {
            label: t("setupChecklist:steps.purchasing.supplierItem"),
            tab: "suppliers",
          },
          firstOrder: {
            label: t("setupChecklist:steps.purchasing.firstOrder"),
            tab: "orders",
          },
        },
      };
    case "lots":
      return {
        icon: Barcode,
        title: t("moduleIntro:modules.lots.title"),
        description: t("moduleIntro:modules.lots.description"),
        steps: {
          // Tracking is set on the item's page.
          trackedItem: {
            label: t("setupChecklist:steps.lots.trackedItem"),
            tab: "settings",
          },
          firstLot: {
            label: t("setupChecklist:steps.lots.firstLot"),
            tab: "lots",
          },
        },
      };
    case "production":
      return {
        icon: Factory,
        title: t("moduleIntro:modules.production.title"),
        description: t("moduleIntro:modules.production.description"),
        steps: {
          project: {
            label: t("setupChecklist:steps.production.project"),
            tab: "settings",
          },
          firstOrder: {
            label: t("setupChecklist:steps.production.firstOrder"),
            tab: "orders",
          },
          firstReport: {
            label: t("setupChecklist:steps.production.firstReport"),
            tab: "orders",
          },
        },
      };
    case "scheduling":
      return {
        icon: CalendarRange,
        title: t("moduleIntro:modules.scheduling.title"),
        description: t("moduleIntro:modules.scheduling.description"),
        steps: {
          hours: {
            label: t("setupChecklist:steps.scheduling.hours"),
            tab: "settings",
          },
          firstPlan: {
            label: t("setupChecklist:steps.scheduling.firstPlan"),
            tab: "timeline",
          },
        },
      };
    case "sales":
      return {
        icon: Handshake,
        title: t("moduleIntro:modules.sales.title"),
        description: t("moduleIntro:modules.sales.description"),
        steps: {
          firstCustomer: {
            label: t("setupChecklist:steps.sales.firstCustomer"),
            tab: "customers",
          },
          firstQuote: {
            label: t("setupChecklist:steps.sales.firstQuote"),
            tab: "quotes",
          },
          firstOrder: {
            label: t("setupChecklist:steps.sales.firstOrder"),
            tab: "orders",
          },
        },
      };
    case "service":
      return {
        icon: Headset,
        title: t("moduleIntro:modules.service.title"),
        description: t("moduleIntro:modules.service.description"),
        steps: {
          project: {
            label: t("setupChecklist:steps.service.project"),
            tab: "settings",
          },
          firstUnit: {
            label: t("setupChecklist:steps.service.firstUnit"),
            tab: "units",
          },
          firstJob: {
            label: t("setupChecklist:steps.service.firstJob"),
            tab: "jobs",
          },
        },
      };
    case "people":
      return {
        icon: Users,
        title: t("moduleIntro:modules.people.title"),
        description: t("moduleIntro:modules.people.description"),
        steps: {
          firstProfile: {
            label: t("setupChecklist:steps.people.firstProfile"),
            tab: "people",
          },
          firstSkill: {
            label: t("setupChecklist:steps.people.firstSkill"),
            tab: "skills",
          },
          firstShift: {
            label: t("setupChecklist:steps.people.firstShift"),
            tab: "settings",
          },
        },
      };
    case "planning":
      return {
        icon: ListChecks,
        title: t("moduleIntro:modules.planning.title"),
        description: t("moduleIntro:modules.planning.description"),
        steps: {
          settings: {
            label: t("setupChecklist:steps.planning.settings"),
            tab: "settings",
          },
          // An item's planning is set on its own page.
          itemPlanning: {
            label: t("setupChecklist:steps.planning.itemPlanning"),
          },
          firstRun: {
            label: t("setupChecklist:steps.planning.firstRun"),
            tab: "runs",
          },
        },
      };
    case "training":
      return {
        icon: GraduationCap,
        title: t("moduleIntro:modules.training.title"),
        description: t("moduleIntro:modules.training.description"),
        steps: {
          firstCourse: {
            label: t("setupChecklist:steps.training.firstCourse"),
            tab: "courses",
          },
          // A course is given from its own page, reached from the list.
          firstAssignment: {
            label: t("setupChecklist:steps.training.firstAssignment"),
            tab: "courses",
          },
        },
      };
    case "configurator":
      return {
        icon: SlidersHorizontal,
        title: t("moduleIntro:modules.configurator.title"),
        description: t("moduleIntro:modules.configurator.description"),
        steps: {
          firstFamily: {
            label: t("setupChecklist:steps.configurator.firstFamily"),
            tab: "families",
          },
          materialProperty: {
            label: t("setupChecklist:steps.configurator.materialProperty"),
            tab: "materials",
          },
          substance: {
            label: t("setupChecklist:steps.configurator.substance"),
            tab: "substances",
          },
        },
      };
  }
}
