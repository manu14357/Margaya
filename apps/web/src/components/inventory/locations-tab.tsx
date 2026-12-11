import { Link, useNavigate } from "@tanstack/react-router";
import { FolderInput, MapPin, Plus, QrCode } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListToolbar,
  MetaLine,
  type MoreAction,
  MoreActions,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { LocationRow } from "@/fetchers/inventory/stock";
import { useLocations } from "@/hooks/queries/inventory/use-stock";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { AdoptLocationsDialog } from "./adopt-locations-dialog";
import { PagedList, SiteFilter, useSearchText } from "./list-parts";
import { LocationFormDialog } from "./location-form-dialog";
import { LocationLabelsDialog } from "./stock-labels";

const VIEWS = ["active", "inactive", "all"] as const;

/** The places stock is kept in, by code, with where each one is. */
export function LocationsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canManageWorkspace } = useWorkspacePermission();
  const mayEdit = canManageWorkspace();
  const [dialog, setDialog] = useState<"new" | "adopt" | "labels" | null>(null);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const view = VIEWS.find((known) => known === search.view) ?? "active";
  const locations = useLocations(workspaceId, {
    q: search.q,
    siteId: search.siteId,
    view,
  });
  const rows = locations.data?.pages.flatMap((page) => page.locations) ?? [];
  const viewLabels: Record<(typeof VIEWS)[number], string> = {
    active: t("inventory:locations.views.active"),
    inactive: t("inventory:locations.views.inactive"),
    all: t("inventory:locations.views.all"),
  };
  const toggle = (name: NonNullable<typeof dialog>) => (open: boolean) =>
    setDialog(open ? name : null);
  const more: MoreAction[] = [
    ...(mayEdit
      ? [
          {
            id: "adopt",
            label: t("inventory:locations.adopt.title"),
            icon: FolderInput,
            onSelect: () => setDialog("adopt"),
          },
        ]
      : []),
    ...(rows.length > 0
      ? [
          {
            id: "labels",
            label: t("inventory:locations.printLabels"),
            icon: QrCode,
            onSelect: () => setDialog("labels"),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageActions>
        {mayEdit && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:locations.new")}
            onClick={() => setDialog("new")}
          />
        )}
        <MoreActions actions={more} />
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:locations.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:locations.filterView")}
          value={view}
          options={VIEWS.map((value) => ({ value, label: viewLabels[value] }))}
          onChange={(next) =>
            onSearchChange({ view: next === "active" ? "" : (next ?? "") })
          }
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <PagedList
        query={locations}
        rows={(page) => page.locations}
        label={t("inventory:tabs.locations")}
        row={(location) => (
          <LocationListRow
            key={location.id}
            workspaceId={workspaceId}
            location={location}
          />
        )}
        filtered={Boolean(search.q || search.siteId || search.view)}
        onClear={() => {
          setText("");
          onSearchChange({ q: "", siteId: "", view: "" });
        }}
        empty={
          <EmptyState
            icon={<MapPin aria-hidden />}
            title={t("inventory:locations.emptyTitle")}
            description={t("inventory:locations.emptyDescription")}
            action={
              mayEdit && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" onClick={() => setDialog("new")}>
                    <Plus aria-hidden />
                    {t("inventory:locations.new")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setDialog("adopt")}
                  >
                    {t("inventory:locations.adopt.title")}
                  </Button>
                </div>
              )
            }
          />
        }
      />
      <LocationFormDialog
        workspaceId={workspaceId}
        defaults={{ siteId: search.siteId }}
        open={dialog === "new"}
        onOpenChange={toggle("new")}
        onSaved={(location) =>
          void navigate({
            to: "/dashboard/workspace/$workspaceId/inventory/locations/$binId",
            params: { workspaceId, binId: location.id },
          })
        }
      />
      <AdoptLocationsDialog
        workspaceId={workspaceId}
        open={dialog === "adopt"}
        onOpenChange={toggle("adopt")}
      />
      <LocationLabelsDialog
        workspaceId={workspaceId}
        locations={rows}
        open={dialog === "labels"}
        onOpenChange={toggle("labels")}
      />
    </>
  );
}

export function LocationListRow({
  workspaceId,
  location,
}: {
  workspaceId: string;
  location: LocationRow;
}) {
  const { t } = useTranslation();
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
            params={{ workspaceId, binId: location.id }}
          />
        }
        number={location.code}
        title={location.name}
        muted={!location.active}
        meta={
          <>
            {!location.active && (
              <Badge variant="outline">{t("inventory:locations.off")}</Badge>
            )}
            {!location.nettable && (
              <Badge variant="outline">
                {t("inventory:locations.notAvailable")}
              </Badge>
            )}
            <MetaLine
              parts={[
                location.workCenter?.name,
                ...location.storageTypes,
                location.path ?? location.site.name,
                t("inventory:locations.itemCount", {
                  count: location.itemCount,
                }),
              ]}
            />
          </>
        }
      />
    </li>
  );
}
