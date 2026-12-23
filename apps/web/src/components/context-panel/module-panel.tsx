import { useLocation, useNavigate } from "@tanstack/react-router";
import { type LucideIcon, SlidersHorizontal } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useCustomizeSidebarDialog } from "@/components/common/customize-sidebar-dialog";
import type { ModuleDestination } from "@/components/common/shell-destinations";
import {
  PanelHint,
  PanelLink,
  PanelSection,
} from "@/components/context-panel/panel-primitives";
import { useCostingSections } from "@/components/costing/costing-sections";
import {
  INVENTORY_PAGE_ROUTES,
  useInventorySections,
} from "@/components/inventory/inventory-sections";
import {
  ITEMS_PAGE_ROUTES,
  useItemsSections,
} from "@/components/items/item-sections";
import { useLotsSections } from "@/components/lots/lots-sections";
import {
  MAINTENANCE_PAGE_ROUTES,
  useMaintenanceSections,
} from "@/components/maintenance/maintenance-sections";
import { usePlanningSections } from "@/components/material-planning/planning-sections";
import {
  PEOPLE_PAGE_ROUTES,
  usePeopleSections,
} from "@/components/people/people-sections";
import {
  PRODUCTION_PAGE_ROUTES,
  useProductionSections,
} from "@/components/production/production-sections";
import { usePurchasingSections } from "@/components/purchasing/purchasing-sections";
import { useQualitySections } from "@/components/quality/quality-sections";
import { useSalesSections } from "@/components/sales/sales-sections";
import { useSchedulingSections } from "@/components/scheduling/scheduling-sections";
import {
  SERVICE_PAGE_ROUTES,
  useServiceSections,
} from "@/components/service/service-sections";
import { useTrainingSections } from "@/components/training/training-ui";
import { useSharedDeviceMode } from "@/lib/shared-device";
import { APP_DESCRIPTION_KEYS } from "@/lib/workspace-apps";

type Section<Key extends string> = {
  key: Key;
  label: string;
  icon: LucideIcon;
};

/**
 * A module's panel (Quality, Inventory and the others): the module's sections,
 * read from the same hook as the page's tab row so the two never drift,
 * then what the module is for and where it is switched on or off.
 */
export function ModulePanel({
  module,
  workspaceId,
}: {
  module: ModuleDestination;
  workspaceId: string;
}) {
  const { t } = useTranslation();
  const openCustomize = useCustomizeSidebarDialog((state) => state.setOpen);
  const onDevice = useSharedDeviceMode();

  return (
    <>
      {module === "quality" && <QualitySections workspaceId={workspaceId} />}
      {module === "maintenance" && (
        <MaintenanceSections workspaceId={workspaceId} />
      )}
      {module === "costing" && <CostingSections workspaceId={workspaceId} />}
      {module === "items" && <ItemsSections workspaceId={workspaceId} />}
      {module === "inventory" && (
        <InventorySections workspaceId={workspaceId} />
      )}
      {module === "purchasing" && (
        <PurchasingSections workspaceId={workspaceId} />
      )}
      {module === "lots" && <LotsSections workspaceId={workspaceId} />}
      {module === "production" && (
        <ProductionSections workspaceId={workspaceId} />
      )}
      {module === "scheduling" && (
        <SchedulingSections workspaceId={workspaceId} />
      )}
      {module === "planning" && <PlanningSections workspaceId={workspaceId} />}
      {module === "sales" && <SalesSections workspaceId={workspaceId} />}
      {module === "service" && <ServiceSections workspaceId={workspaceId} />}
      {module === "people" && <PeopleSections workspaceId={workspaceId} />}
      {module === "training" && <TrainingSections workspaceId={workspaceId} />}
      <PanelSection>
        <PanelHint>{t(APP_DESCRIPTION_KEYS[module])}</PanelHint>
        {onDevice ? null : (
          <PanelLink
            label={t("navigation:customize.open")}
            icon={SlidersHorizontal}
            onSelect={() => openCustomize(true)}
          />
        )}
      </PanelSection>
    </>
  );
}

/**
 * The section the page shows. On the module's home it is the `?tab=` the
 * page accepts, else its first tab; on a detail route it is the section
 * the record belongs to (the first path segment after the home).
 */
function useActiveSection<Key extends string>(
  home: string,
  sections: readonly Section<Key>[],
  detailSections: Record<string, Key>,
): Key | undefined {
  const { pathname, tab } = useLocation({
    select: (location) => ({
      pathname: location.pathname,
      tab: (location.search as Record<string, unknown>).tab,
    }),
  });
  if (pathname === home || pathname === `${home}/`) {
    return (
      sections.find((section) => section.key === tab)?.key ?? sections[0]?.key
    );
  }
  if (!pathname.startsWith(`${home}/`)) return undefined;
  const segment = pathname.slice(home.length + 1).split("/")[0];
  return Object.hasOwn(detailSections, segment)
    ? detailSections[segment]
    : undefined;
}

function SectionLinks<Key extends string>({
  sections,
  active,
  onSelect,
}: {
  sections: readonly Section<Key>[];
  active: Key | undefined;
  onSelect: (key: Key) => void;
}) {
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() => onSelect(section.key)}
        />
      ))}
    </PanelSection>
  );
}

function TrainingSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useTrainingSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/training`,
    sections,
    { learn: "my", courses: "courses" },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/training",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function QualitySections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useQualitySections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/quality`,
    sections,
    { issues: "issues", gauges: "gauges" },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/quality",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function MaintenanceSections({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = useMaintenanceSections();
  const home = `/dashboard/workspace/${workspaceId}/maintenance`;
  const active = useActiveSection(home, sections, {
    orders: "orders",
    plans: "plans",
    "work-centers": "workCenters",
  });
  if (isLoading) return null;
  return (
    <>
      {sections.length > 0 && (
        <SectionLinks
          sections={sections}
          active={active}
          onSelect={(tab) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/maintenance",
              params: { workspaceId },
              search: { tab },
            })
          }
        />
      )}
      {pages.length > 0 && (
        <PanelSection label={t("navigation:sidebar.more")}>
          {pages.map((page) => {
            const to = MAINTENANCE_PAGE_ROUTES[page.key];
            return (
              <PanelLink
                key={page.key}
                label={page.label}
                icon={page.icon}
                active={pathname === to.replace("$workspaceId", workspaceId)}
                onSelect={() => void navigate({ to, params: { workspaceId } })}
              />
            );
          })}
        </PanelSection>
      )}
    </>
  );
}

function CostingSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useCostingSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/costing`,
    sections,
    { project: "projects" },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/costing",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function ItemsSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = useItemsSections();
  // An item's page belongs to the Items section.
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/items`,
    sections,
    { item: "items" },
  );
  if (isLoading || (sections.length === 0 && pages.length === 0)) return null;
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/items",
              params: { workspaceId },
              search: { tab: section.key },
            })
          }
        />
      ))}
      {pages.map((page) => {
        const to = ITEMS_PAGE_ROUTES[page.key];
        return (
          <PanelLink
            key={page.key}
            label={page.label}
            icon={page.icon}
            active={pathname === to.replace("$workspaceId", workspaceId)}
            onSelect={() => void navigate({ to, params: { workspaceId } })}
          />
        );
      })}
    </PanelSection>
  );
}

function InventorySections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = useInventorySections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/inventory`,
    sections,
    { documents: "documents", counts: "counts", locations: "locations" },
  );
  if (isLoading || (sections.length === 0 && pages.length === 0)) return null;
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/inventory",
              params: { workspaceId },
              search: { tab: section.key },
            })
          }
        />
      ))}
      {pages.map((page) => {
        const to = INVENTORY_PAGE_ROUTES[page.key];
        return (
          <PanelLink
            key={page.key}
            label={page.label}
            icon={page.icon}
            active={pathname === to.replace("$workspaceId", workspaceId)}
            onSelect={() => void navigate({ to, params: { workspaceId } })}
          />
        );
      })}
    </PanelSection>
  );
}

function PurchasingSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = usePurchasingSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/purchasing`,
    sections,
    {
      orders: "orders",
      suppliers: "suppliers",
      rfqs: "quotes",
      quotes: "quotes",
    },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/purchasing",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function LotsSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useLotsSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/lots`,
    sections,
    { lot: "lots", recalls: "recalls" },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/lots",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function ProductionSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = useProductionSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/production`,
    sections,
    { orders: "orders", instructions: "instructions" },
  );
  if (isLoading || (sections.length === 0 && pages.length === 0)) return null;
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/production",
              params: { workspaceId },
              search: { tab: section.key },
            })
          }
        />
      ))}
      {pages.map((page) => {
        const to = PRODUCTION_PAGE_ROUTES[page.key];
        const home = to.replace("$workspaceId", workspaceId);
        return (
          <PanelLink
            key={page.key}
            label={page.label}
            icon={page.icon}
            active={pathname === home || pathname.startsWith(`${home}/`)}
            onSelect={() => void navigate({ to, params: { workspaceId } })}
          />
        );
      })}
    </PanelSection>
  );
}

function SchedulingSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useSchedulingSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/scheduling`,
    sections,
    {},
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/scheduling",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function PlanningSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = usePlanningSections(workspaceId);
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/planning`,
    sections,
    {},
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/planning",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function SalesSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const { sections, isLoading } = useSalesSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/sales`,
    sections,
    {
      orders: "orders",
      quotes: "quotes",
      invoices: "invoices",
      customers: "customers",
      "price-lists": "prices",
    },
  );
  if (isLoading || sections.length === 0) return null;
  return (
    <SectionLinks
      sections={sections}
      active={active}
      onSelect={(tab) =>
        void navigate({
          to: "/dashboard/workspace/$workspaceId/sales",
          params: { workspaceId },
          search: { tab },
        })
      }
    />
  );
}

function ServiceSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = useServiceSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/service`,
    sections,
    {
      jobs: "jobs",
      units: "units",
      contracts: "contracts",
      returns: "returns",
      customers: "customers",
      invoices: "invoices",
    },
  );
  if (isLoading || (sections.length === 0 && pages.length === 0)) return null;
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/service",
              params: { workspaceId },
              search: { tab: section.key },
            })
          }
        />
      ))}
      {pages.map((page) => {
        const to = SERVICE_PAGE_ROUTES[page.key];
        const home = to.replace("$workspaceId", workspaceId);
        return (
          <PanelLink
            key={page.key}
            label={page.label}
            icon={page.icon}
            active={pathname === home || pathname.startsWith(`${home}/`)}
            onSelect={() => void navigate({ to, params: { workspaceId } })}
          />
        );
      })}
    </PanelSection>
  );
}

function PeopleSections({ workspaceId }: { workspaceId: string }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { sections, pages, isLoading } = usePeopleSections();
  const active = useActiveSection(
    `/dashboard/workspace/${workspaceId}/people`,
    sections,
    { person: "people", skills: "skills" },
  );
  if (isLoading || (sections.length === 0 && pages.length === 0)) return null;
  return (
    <PanelSection>
      {sections.map((section) => (
        <PanelLink
          key={section.key}
          label={section.label}
          icon={section.icon}
          active={section.key === active}
          onSelect={() =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/people",
              params: { workspaceId },
              search: { tab: section.key },
            })
          }
        />
      ))}
      {pages.map((page) => {
        const to = PEOPLE_PAGE_ROUTES[page.key];
        const home = to.replace("$workspaceId", workspaceId);
        return (
          <PanelLink
            key={page.key}
            label={page.label}
            icon={page.icon}
            active={pathname === home || pathname.startsWith(`${home}/`)}
            onSelect={() => void navigate({ to, params: { workspaceId } })}
          />
        );
      })}
    </PanelSection>
  );
}
