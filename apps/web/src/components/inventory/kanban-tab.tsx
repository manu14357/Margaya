import { Plus, QrCode, RefreshCw } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListToolbar,
  MetaLine,
  MoreActions,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { KanbanCard } from "@/fetchers/inventory/stock";
import { useKanbanCards } from "@/hooks/queries/inventory/use-stock";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { KanbanCardDialog } from "./kanban-card-dialog";
import { KanbanFormDialog } from "./kanban-form-dialog";
import { PagedList, SiteFilter, useSearchText } from "./list-parts";
import { stockItemCode } from "./pickers";
import { useFormatQuantity } from "./quantity";
import { KanbanLabelsDialog } from "./stock-labels";

const FILTERS = ["active", "open", "inactive", "all"] as const;

/**
 * Kanban cards: each asks for one refill of one item. `view` in the address
 * is the opened card, which is what a printed card's code points at.
 */
export function KanbanTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canAdjustStock } = useWorkspacePermission();
  const mayEdit = canAdjustStock();
  const [creating, setCreating] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [editing, setEditing] = useState<KanbanCard | null>(null);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const filter = FILTERS.find((known) => known === search.status) ?? "active";
  const cards = useKanbanCards(workspaceId, {
    q: search.q,
    siteId: search.siteId,
    itemId: search.itemId,
    view: filter,
  });
  const rows = cards.data?.pages.flatMap((page) => page.cards) ?? [];
  const labels: Record<(typeof FILTERS)[number], string> = {
    active: t("inventory:kanban.views.active"),
    open: t("inventory:kanban.views.open"),
    inactive: t("inventory:kanban.views.inactive"),
    all: t("inventory:kanban.views.all"),
  };

  return (
    <>
      <PageActions>
        {mayEdit && (
          <HeaderAction
            icon={Plus}
            label={t("inventory:kanban.new")}
            onClick={() => setCreating(true)}
          />
        )}
        <MoreActions
          actions={
            rows.length > 0
              ? [
                  {
                    id: "print",
                    label: t("inventory:kanban.printCards"),
                    icon: QrCode,
                    onSelect: () => setPrinting(true),
                  },
                ]
              : []
          }
        />
      </PageActions>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("inventory:kanban.search")}
        />
        <OptionSelect
          size="sm"
          label={t("inventory:kanban.filterView")}
          value={filter}
          options={FILTERS.map((value) => ({ value, label: labels[value] }))}
          onChange={(next) =>
            onSearchChange({ status: next === "active" ? "" : (next ?? "") })
          }
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
      </ListToolbar>
      <PagedList
        query={cards}
        rows={(page) => page.cards}
        label={t("inventory:tabs.kanban")}
        row={(card) => (
          <KanbanRow
            key={card.id}
            card={card}
            onOpen={() => onSearchChange({ view: card.id })}
          />
        )}
        filtered={Boolean(
          search.q || search.siteId || search.status || search.itemId,
        )}
        onClear={() => {
          setText("");
          onSearchChange({ q: "", siteId: "", status: "", itemId: "" });
        }}
        empty={
          <EmptyState
            icon={<RefreshCw aria-hidden />}
            title={t("inventory:kanban.emptyTitle")}
            description={t("inventory:kanban.emptyDescription")}
            action={
              mayEdit && (
                <Button size="sm" onClick={() => setCreating(true)}>
                  <Plus aria-hidden />
                  {t("inventory:kanban.new")}
                </Button>
              )
            }
          />
        }
      />
      <KanbanCardDialog
        workspaceId={workspaceId}
        cardId={search.view ?? null}
        onClose={() => onSearchChange({ view: "" })}
        onEdit={setEditing}
      />
      <KanbanFormDialog
        workspaceId={workspaceId}
        defaults={{ siteId: search.siteId, itemId: search.itemId }}
        open={creating}
        onOpenChange={setCreating}
      />
      <KanbanFormDialog
        workspaceId={workspaceId}
        card={editing ?? undefined}
        open={editing !== null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
      <KanbanLabelsDialog
        workspaceId={workspaceId}
        cards={rows}
        open={printing}
        onOpenChange={setPrinting}
      />
    </>
  );
}

function KanbanRow({ card, onOpen }: { card: KanbanCard; onOpen: () => void }) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  return (
    <li>
      <ListRowLink
        link={<button type="button" onClick={onOpen} />}
        number={card.number}
        title={
          <>
            {stockItemCode(card.item)}{" "}
            <span className="font-normal text-muted-foreground">
              {card.item.name}
            </span>
          </>
        }
        muted={!card.active}
        meta={
          <>
            {!card.active && (
              <Badge variant="outline">{t("inventory:kanban.off")}</Badge>
            )}
            {card.openRefill && (
              <Badge variant="info">{t("inventory:kanban.underWay")}</Badge>
            )}
            <MetaLine
              parts={[
                card.fromBin && card.bin
                  ? t("inventory:documents.fromTo", {
                      from: card.fromBin.code,
                      to: card.bin.code,
                    })
                  : (card.bin?.code ?? card.site.name),
                card.levelQuantity !== null &&
                  t("inventory:kanban.level", {
                    quantity: format(card.levelQuantity),
                  }),
              ]}
            />
            <span className="font-medium text-[13px] tabular-nums">
              {format(card.quantity, card.item.unitCode)}
            </span>
          </>
        }
      />
    </li>
  );
}
