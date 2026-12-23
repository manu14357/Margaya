import {
  type Announcements,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  useDraggable,
  useDroppable,
} from "@dnd-kit/core";
import { Link } from "@tanstack/react-router";
import { GripVertical, User } from "lucide-react";
import { type HTMLAttributes, type ReactNode, type Ref, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BOARD_LIST,
  BoardColumn,
  BoardColumns,
  placeCoordinates,
  placeUnder,
  useBoardSensors,
} from "@/components/common/board-column";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type {
  Opportunity,
  Pipeline,
  PipelineStage,
} from "@/fetchers/sales/pipeline";
import { cn } from "@/lib/cn";
import { SalesMoney } from "./money";
import { LostDialog } from "./opportunity-dialogs";
import {
  CloseDay,
  dealQuoteLinks,
  OpportunityMenu,
  useDealMoves,
  useMayChangeDeals,
} from "./pipeline-ui";

/** A deal on the board: what, for whom, how much and by when. */
function DealCard({
  workspaceId,
  deal,
  tools,
  className,
  ref,
  ...props
}: {
  workspaceId: string;
  deal: Opportunity;
  tools?: ReactNode;
  ref?: Ref<HTMLDivElement>;
} & HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      ref={ref}
      data-slot="deal-card"
      className={cn(
        "relative flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/80 bg-card p-2.5 text-sm shadow-xs/5",
        className,
      )}
      {...props}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <Link
            to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
            params={{
              workspaceId,
              projectId: deal.projectId,
              taskId: deal.taskId,
            }}
            draggable={false}
            className="block break-words rounded-sm font-medium leading-snug outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {deal.title}
          </Link>
          {deal.customer && (
            <span className="block break-words text-muted-foreground">
              {deal.customer.name}
            </span>
          )}
        </div>
        {tools && <div className="-me-1 -mt-1 flex shrink-0">{tools}</div>}
      </div>
      {(deal.valueHidden || deal.value !== null) && (
        <SalesMoney
          value={deal.value}
          currency={deal.currency ?? ""}
          className="font-medium"
        />
      )}
      <MetaLine
        parts={[
          deal.expectedCloseOn && deal.outcome === "open" ? (
            <CloseDay key="close" deal={deal} />
          ) : null,
          deal.lostReason?.name,
          ...dealQuoteLinks(workspaceId, deal),
        ]}
      />
      {deal.owner && (
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
          <User aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{deal.owner.name}</span>
        </span>
      )}
    </div>
  );
}

function DraggableDeal({
  workspaceId,
  deal,
  stages,
}: {
  workspaceId: string;
  deal: Opportunity;
  stages: readonly PipelineStage[];
}) {
  const { t } = useTranslation();
  const drag = useDraggable({ id: deal.taskId });
  return (
    <DealCard
      ref={drag.setNodeRef}
      workspaceId={workspaceId}
      deal={deal}
      className={cn(
        "cursor-grab touch-manipulation",
        drag.isDragging && "opacity-40",
      )}
      // The whole card drags by mouse or touch; keys work on the grip alone.
      {...drag.listeners}
      tools={
        <>
          <Button
            ref={drag.setActivatorNodeRef}
            variant="ghost"
            size="icon-sm"
            className="cursor-grab text-muted-foreground max-sm:hidden"
            {...drag.attributes}
            aria-roledescription={undefined}
            aria-label={t("sales:pipeline.drag", { name: deal.title })}
          >
            <GripVertical aria-hidden />
          </Button>
          <OpportunityMenu
            workspaceId={workspaceId}
            deal={deal}
            stages={stages}
          />
        </>
      }
    />
  );
}

function StageColumn({
  workspaceId,
  stage,
  stages,
  deals,
  drags,
}: {
  workspaceId: string;
  stage: PipelineStage;
  stages: readonly PipelineStage[];
  deals: readonly Opportunity[];
  drags: boolean;
}) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: stage.slug,
    disabled: !drags,
  });
  return (
    <BoardColumn
      name={stage.name}
      count={deals.length}
      aside={
        stage.totals && stage.totals.length > 0 ? (
          <span className="flex flex-col items-end text-muted-foreground text-xs">
            <span className="sr-only">{t("sales:pipeline.total")} </span>
            {stage.totals.map((total) => (
              <SalesMoney
                key={total.currency}
                value={total.value}
                currency={total.currency}
              />
            ))}
          </span>
        ) : undefined
      }
    >
      <ul ref={setNodeRef} className={cn(BOARD_LIST, isOver && "bg-accent/50")}>
        {deals.map((deal) => (
          <li key={deal.taskId} className="min-w-0">
            {drags ? (
              <DraggableDeal
                workspaceId={workspaceId}
                deal={deal}
                stages={stages}
              />
            ) : (
              <DealCard
                workspaceId={workspaceId}
                deal={deal}
                tools={
                  <OpportunityMenu workspaceId={workspaceId} deal={deal} />
                }
              />
            )}
          </li>
        ))}
        {deals.length === 0 && (
          <li className="px-2 py-6 text-center text-muted-foreground text-sm">
            {t("sales:pipeline.emptyStage")}
          </li>
        )}
      </ul>
    </BoardColumn>
  );
}

/**
 * The stages side by side. A card moves by mouse, touch, or the grip's keys;
 * its menu does the same without a drag. Dropping it on a won or lost stage
 * decides the deal, and losing it asks why.
 */
export function PipelineBoard({
  workspaceId,
  pipeline,
  stages,
}: {
  workspaceId: string;
  pipeline: Pipeline;
  /** The stages to show. */
  stages: readonly PipelineStage[];
}) {
  const { t } = useTranslation();
  const drags = useMayChangeDeals();
  const [dragging, setDragging] = useState<Opportunity | null>(null);
  // The lost deal's dialog; the deal stays while it closes.
  const [lost, setLost] = useState<Opportunity | null>(null);
  const [asking, setAsking] = useState(false);
  const moves = useDealMoves(workspaceId, null);
  const sensors = useBoardSensors(placeCoordinates);
  const dealOf = (id: string | number) =>
    pipeline.opportunities.find((deal) => deal.taskId === String(id));
  const stageOf = (slug: string | number | undefined) =>
    stages.find((stage) => stage.slug === slug);

  const name = (id: string | number) => dealOf(id)?.title ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) =>
      t("sales:pipeline.said.picked", { name: name(active.id) }),
    onDragOver: ({ active, over }) =>
      over
        ? t("sales:pipeline.said.over", {
            name: name(active.id),
            stage: stageOf(over.id)?.name ?? "",
          })
        : undefined,
    onDragEnd: ({ active, over }) =>
      over
        ? t("sales:pipeline.said.dropped", {
            name: name(active.id),
            stage: stageOf(over.id)?.name ?? "",
          })
        : t("sales:pipeline.said.cancelled", { name: name(active.id) }),
    onDragCancel: ({ active }) =>
      t("sales:pipeline.said.cancelled", { name: name(active.id) }),
  };

  const drop = ({ active, over }: DragEndEvent) => {
    setDragging(null);
    const deal = dealOf(active.id);
    const stage = stageOf(over?.id);
    if (!deal || !stage || deal.stage === stage.slug) return;
    if (stage.outcome === "lost" && deal.outcome !== "lost") {
      setLost(deal);
      setAsking(true);
      return;
    }
    moves.toStage(deal, stage.slug);
  };

  return (
    <DndContext
      accessibility={{
        announcements,
        container: document.body,
        screenReaderInstructions: { draggable: t("sales:pipeline.said.help") },
      }}
      sensors={sensors}
      collisionDetection={placeUnder}
      onDragStart={({ active }) => setDragging(dealOf(active.id) ?? null)}
      onDragCancel={() => setDragging(null)}
      onDragEnd={drop}
    >
      <BoardColumns
        label={t("sales:pipeline.board")}
        data-slot="pipeline-board"
      >
        {stages.map((stage) => (
          <StageColumn
            key={stage.slug}
            workspaceId={workspaceId}
            stage={stage}
            stages={pipeline.stages}
            deals={pipeline.opportunities.filter(
              (deal) => deal.stage === stage.slug,
            )}
            drags={drags}
          />
        ))}
      </BoardColumns>
      <DragOverlay dropAnimation={null}>
        {dragging && (
          <DealCard
            workspaceId={workspaceId}
            deal={dragging}
            className="cursor-grabbing shadow-lg"
          />
        )}
      </DragOverlay>
      {lost && (
        <LostDialog
          workspaceId={workspaceId}
          deal={lost}
          open={asking}
          onOpenChange={setAsking}
        />
      )}
    </DndContext>
  );
}
