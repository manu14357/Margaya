import { useNavigate } from "@tanstack/react-router";
import { HardHat, Plus, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import { useContractors } from "@/hooks/queries/people/use-contractors";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { ContractorDialog } from "./contractor-dialogs";
import {
  ContractorBadges,
  contractorLink,
  useAccessText,
} from "./contractor-ui";

const VIEWS = ["active", "onSite", "all"] as const;
type View = (typeof VIEWS)[number];

/** Contractors and partners who work on site, and who is let in today. */
export function ContractorsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canUpdatePeople } = useWorkspacePermission();
  const keeps = canUpdatePeople();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const view: View = VIEWS.find((one) => one === search.view) ?? "active";
  const q = search.q?.trim() || undefined;
  const contractors = useContractors(workspaceId, {
    ...(q ? { q } : {}),
    ...(view === "onSite" ? { onSite: "true" } : {}),
    ...(view === "all" ? { inactive: "true" } : {}),
  });
  const accessText = useAccessText();
  const labels: Record<View, string> = {
    active: t("people:contractors.views.active"),
    onSite: t("people:contractors.views.onSite"),
    all: t("people:contractors.views.all"),
  };
  const rows = contractors.data?.contractors ?? [];
  const filtered = !!q || view !== "active";

  return (
    <>
      <PageActions>
        {keeps && (
          <HeaderAction
            icon={Plus}
            label={t("people:contractors.add")}
            onClick={() => setAdding(true)}
          />
        )}
      </PageActions>
      <ListToolbar>
        <ToggleGroup
          size="sm"
          variant="outline"
          aria-label={t("people:contractors.views.label")}
          value={[view]}
          onValueChange={([next]) => {
            if (next) onSearchChange({ view: next === "active" ? "" : next });
          }}
          data-tip="people.contractors.onSite"
        >
          {VIEWS.map((one) => (
            <Toggle key={one} value={one} className="px-2 text-xs">
              {labels[one]}
            </Toggle>
          ))}
        </ToggleGroup>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("people:contractors.search")}
        />
      </ListToolbar>

      {contractors.isPending ? (
        <RowsSkeleton />
      ) : !contractors.data ? (
        <LoadError onRetry={() => void contractors.refetch()} />
      ) : rows.length === 0 && filtered ? (
        <EmptyState
          icon={<SearchX aria-hidden />}
          title={
            view === "onSite" && !q
              ? t("people:contractors.nobodyOnSiteTitle")
              : t("people:contractors.noMatchTitle")
          }
          description={
            view === "onSite" && !q
              ? t("people:contractors.nobodyOnSiteDescription")
              : t("people:contractors.noMatchDescription")
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<HardHat aria-hidden />}
          title={t("people:contractors.emptyTitle")}
          description={t("people:contractors.emptyDescription")}
          action={
            keeps ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t("people:contractors.add")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("people:tabs.contractors")}>
          {rows.map((contractor) => (
            <li key={contractor.id}>
              <ListRowLink
                link={contractorLink(workspaceId, contractor.id)}
                title={contractor.name}
                muted={!contractor.active}
                meta={
                  <>
                    <ContractorBadges contractor={contractor} />
                    <MetaLine
                      parts={[
                        contractor.company,
                        contractor.site?.name,
                        accessText(contractor),
                        contractor.skills.length > 0 &&
                          t("people:contractors.skillCount", {
                            count: contractor.skills.length,
                          }),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      )}

      {adding && (
        <ContractorDialog
          workspaceId={workspaceId}
          contractor={null}
          onClose={() => setAdding(false)}
          onCreated={(contractorId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/people/contractors/$contractorId",
              params: { workspaceId, contractorId },
            })
          }
        />
      )}
    </>
  );
}
