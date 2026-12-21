import { useNavigate } from "@tanstack/react-router";
import { Package, Plus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListToolbar,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { useHandlingUnits } from "@/hooks/queries/inventory/use-handling-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { CreateUnitDialog, UnitRow } from "./handling-unit-dialogs";
import { PagedList, SiteFilter, useSearchText } from "./list-parts";

const VIEWS = ["packing", "closed", "shipped", "all"] as const;
type View = (typeof VIEWS)[number];

/**
 * Handling units: the boxes and pallets goods are packed into. Outer units
 * only; the units inside show on their outer unit's page.
 */
export function HandlingUnitsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canMoveStock } = useWorkspacePermission();
  const mayEdit = canMoveStock();
  const [creating, setCreating] = useState(false);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const view: View = VIEWS.find((known) => known === search.status) ?? "all";
  // A number searched for may be a unit inside another: search them all.
  const units = useHandlingUnits(workspaceId, {
    q: search.q,
    siteId: search.siteId,
    view,
    topLevel: search.q ? undefined : "true",
  });
  const labels: Record<View, string> = {
    packing: t("inventory:units.views.packing"),
    closed: t("inventory:units.views.closed"),
    shipped: t("inventory:units.views.shipped"),
    all: t("inventory:units.views.all"),
  };
  return (
    <>
      <PageActions>
        {mayEdit && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:units.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:units.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:units.filterView")}
          value={view}
          options={VIEWS.map((value) => ({ value, label: labels[value] }))}
          onChange={(next) =>
            onSearchChange({ status: next === "all" ? "" : (next ?? "") })
          }
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <PagedList
        query={units}
        rows={(page) => page.units}
        label={t("inventory:tabs.units")}
        row={(unit) => (
          <UnitRow key={unit.id} workspaceId={workspaceId} unit={unit} />
        )}
        filtered={Boolean(search.q || search.siteId || search.status)}
        onClear={() => {
          setText("");
          onSearchChange({ q: "", siteId: "", status: "" });
        }}
        empty={
          <EmptyState
            icon={<Package aria-hidden />}
            title={t("inventory:units.emptyTitle")}
            description={t("inventory:units.emptyDescription")}
            action={
              mayEdit && (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("inventory:units.new")}
                </Button>
              )
            }
          />
        }
      />
      <CreateUnitDialog
        workspaceId={workspaceId}
        open={creating}
        onOpenChange={setCreating}
        defaults={{ siteId: search.siteId }}
        onCreated={(unit) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/units/$unitId",
            params: { workspaceId, unitId: unit.id },
          })
        }
      />
    </>
  );
}
