import { Link } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { stockItemCode } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  LoadError,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { useDay } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  exportTrace,
  type TraceDirection,
  type TraceDocument,
  type TracedLot,
  type TracedLots,
  type TracedOrder,
} from "@/fetchers/lots/recalls";
import { useLotTrace } from "@/hooks/queries/lots/use-lots";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { CsvButton } from "./csv-button";
import { GenealogyGraph } from "./genealogy-graph";
import { LotLink, LotStatusBadge } from "./lot-status";
import { ExpiryMark } from "./lot-ui";

// A lot's history and future as plain lists: one block per step away from
// the lot, each row saying through what it got there.

/** What a lot was made from, and what it went into. */
export function LotTraceView({
  workspaceId,
  lot,
}: {
  workspaceId: string;
  lot: { id: string; number: string };
}) {
  const { t } = useTranslation();
  const trace = useLotTrace(workspaceId, lot.id);
  // The same trace as lists or as one graph.
  const [shape, setShape] = useState<"lists" | "graph">("lists");
  if (trace.isError && !trace.data) {
    return <LoadError onRetry={() => void trace.refetch()} />;
  }
  if (!trace.data) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <ToggleGroup
        size="sm"
        variant="outline"
        aria-label={t("lots:graph.shape")}
        className="self-start"
        value={[shape]}
        onValueChange={(values) => {
          const next = values[0];
          if (next === "lists" || next === "graph") setShape(next);
        }}
      >
        <ToggleGroupItem value="lists">{t("lots:graph.lists")}</ToggleGroupItem>
        <ToggleGroupItem value="graph">{t("lots:graph.graph")}</ToggleGroupItem>
      </ToggleGroup>
      {shape === "graph" && (
        <GenealogyGraph
          workspaceId={workspaceId}
          trace={trace.data}
          lotId={lot.id}
        />
      )}
      {shape === "lists" &&
        (["down", "up"] as const).map((direction) => {
          const traced = trace.data[direction];
          return (
            traced && (
              <TraceSection
                key={direction}
                workspaceId={workspaceId}
                lot={lot}
                direction={direction}
                traced={traced}
              />
            )
          );
        })}
    </div>
  );
}

function TraceSection({
  workspaceId,
  lot,
  direction,
  traced,
}: {
  workspaceId: string;
  lot: { id: string; number: string };
  direction: TraceDirection;
  traced: TracedLots;
}) {
  const { t } = useTranslation();
  const down = direction === "down";
  const found = traced.lots.length > 1;
  const documents = traced.documents ?? [];
  // Orders the material went into without coming out as a lot: what they make
  // has no lots, or none of it is in stock yet. A trace cut short leaves out
  // what some orders made, so it can't tell.
  const made = new Set(
    traced.links.flatMap((link) =>
      link.kind === "made" ? [link.orderId] : [],
    ),
  );
  const ends = down
    ? traced.orders.filter(
        (order) =>
          (order.item && !order.item.tracked) ||
          (!traced.stopped && !made.has(order.id)),
      )
    : [];
  return (
    <RecordSection
      id={`lot-trace-${direction}`}
      title={down ? t("lots:trace.down") : t("lots:trace.up")}
      actions={
        (found || documents.length > 0) && (
          <CsvButton
            name={`${lot.number}-${direction}`}
            download={() =>
              exportTrace({ workspaceId, lotId: lot.id }, direction)
            }
          />
        )
      }
    >
      <TraceStopped stopped={traced.stopped} />
      {found ? (
        <TracedLotList
          workspaceId={workspaceId}
          traced={traced}
          direction={direction}
        />
      ) : (
        ends.length === 0 && (
          <SectionEmpty>
            {down ? t("lots:trace.downEmpty") : t("lots:trace.upEmpty")}
          </SectionEmpty>
        )
      )}
      {ends.length > 0 && (
        <SectionList>
          {ends.map((order) => (
            <li key={order.id} className="px-3 py-2.5 text-sm">
              <WorkOrderLink workspaceId={workspaceId} order={order} />{" "}
              <span className="text-muted-foreground">
                {order.item && !order.item.tracked
                  ? t("lots:trace.endsHere", { item: order.item.name })
                  : t("lots:trace.inProgress")}
              </span>
            </li>
          ))}
        </SectionList>
      )}
      {documents.length > 0 && (
        <TraceDocuments
          workspaceId={workspaceId}
          title={down ? t("lots:trace.shipments") : t("lots:trace.receipts")}
          documents={documents}
          cut={traced.documentsCut}
          lots={traced.lots}
        />
      )}
    </RecordSection>
  );
}

export function TraceStopped({ stopped }: { stopped: TracedLots["stopped"] }) {
  const { t } = useTranslation();
  if (!stopped) return null;
  return (
    <Alert variant="warning">
      <TriangleAlert aria-hidden />
      <AlertDescription>
        {stopped === "depth"
          ? t("lots:trace.stoppedDepth")
          : t("lots:trace.stoppedSize")}
      </AlertDescription>
    </Alert>
  );
}

/** A work order's number, or words for one the reader may not see. */
export function WorkOrderLink({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: Pick<TracedOrder, "id" | "number">;
}) {
  const { t } = useTranslation();
  const { canReadWorkOrders } = useWorkspacePermission();
  if (!order.number) return <span>{t("lots:trace.hiddenOrder")}</span>;
  if (!canReadWorkOrders()) return <span>{order.number}</span>;
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
      params={{ workspaceId, orderId: order.id }}
      className={TEXT_LINK}
    >
      {order.number}
    </Link>
  );
}

type Via = { orders: string[]; kinds: Set<"split" | "merge" | "consumed"> };

/** Through what each lot was reached: work orders, or a direct link. */
export function viaOf(
  traced: Pick<TracedLots, "links">,
  direction: TraceDirection,
): Map<string, Via> {
  const via = new Map<string, Via>();
  const of = (lotId: string) => {
    const known = via.get(lotId) ?? { orders: [], kinds: new Set() };
    via.set(lotId, known);
    return known;
  };
  for (const link of traced.links) {
    if ("orderId" in link) {
      // Downwards a lot comes out of the order, upwards it went into it.
      if (link.kind !== (direction === "down" ? "made" : "issued")) continue;
      const known = of(link.lotId);
      if (!known.orders.includes(link.orderId)) known.orders.push(link.orderId);
    } else {
      of(direction === "down" ? link.toLotId : link.fromLotId).kinds.add(
        link.kind,
      );
    }
  }
  return via;
}

/** The lots of a trace, one block per step; the starting lots are left out. */
export function TracedLotList({
  workspaceId,
  traced,
  direction,
}: {
  workspaceId: string;
  traced: Pick<TracedLots, "lots" | "orders" | "links">;
  direction: TraceDirection;
}) {
  const { t } = useTranslation();
  const via = viaOf(traced, direction);
  const orders = new Map(traced.orders.map((order) => [order.id, order]));
  const steps = new Map<number, TracedLot[]>();
  for (const lot of traced.lots) {
    if (lot.depth === 0) continue;
    steps.set(lot.depth, [...(steps.get(lot.depth) ?? []), lot]);
  }
  const words = {
    split: t("lots:trace.via.split"),
    merge: t("lots:trace.via.merge"),
    consumed: t("lots:trace.via.consumed"),
  };
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {[...steps]
        .sort(([a], [b]) => a - b)
        .map(([depth, lots]) => (
          <div key={depth} className="flex min-w-0 flex-col gap-1.5">
            {steps.size > 1 && (
              <h3 className="text-muted-foreground text-xs">
                {t("lots:trace.step", { count: depth })}
              </h3>
            )}
            <SectionList>
              {lots.map((lot) => {
                const reached = via.get(lot.id);
                return (
                  <TracedLotRow
                    key={lot.id}
                    workspaceId={workspaceId}
                    lot={lot}
                    via={[
                      ...[...(reached?.kinds ?? [])].map((kind) => words[kind]),
                      ...(reached?.orders ?? []).map((id) => {
                        const order = orders.get(id);
                        return order ? (
                          <WorkOrderLink
                            key={id}
                            workspaceId={workspaceId}
                            order={order}
                          />
                        ) : null;
                      }),
                    ]}
                  />
                );
              })}
            </SectionList>
          </div>
        ))}
    </div>
  );
}

export function TracedLotRow({
  workspaceId,
  lot,
  via = [],
}: {
  workspaceId: string;
  lot: TracedLot;
  via?: ReactNode[];
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      <div className="min-w-0 flex-1 basis-56 space-y-0.5">
        <div className="min-w-0 break-words text-sm">
          <LotLink
            workspaceId={workspaceId}
            lotId={lot.id}
            number={lot.number}
          />{" "}
          <span className="text-muted-foreground">{lot.item.name}</span>
        </div>
        <MetaLine
          parts={[
            stockItemCode(lot.item),
            ...via,
            lot.expiresOn && <ExpiryMark key="expiry" lot={lot} />,
          ]}
        />
      </div>
      <div className="flex items-center gap-2">
        {lot.status !== "available" && <LotStatusBadge status={lot.status} />}
        {lot.onHand !== null && (
          <span className="text-right text-sm tabular-nums">
            {t("lots:trace.inStock", {
              quantity: format(lot.onHand, lot.item.unitCode),
            })}
          </span>
        )}
      </div>
    </li>
  );
}

/** Receipts that brought lots in, or shipments that sent them out. */
export function TraceDocuments({
  workspaceId,
  title,
  documents,
  cut,
  lots,
}: {
  workspaceId: string;
  title: string;
  documents: readonly TraceDocument[];
  cut: boolean;
  lots: readonly { id: string; number: string; item: { unitCode: string } }[];
}) {
  const { t } = useTranslation();
  const day = useDay();
  const format = useFormatQuantity();
  const { canReadStock } = useWorkspacePermission();
  const byId = new Map(lots.map((lot) => [lot.id, lot]));
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <h3 className="text-muted-foreground text-xs">{title}</h3>
      <SectionList>
        {documents.map((document) => {
          const lot = byId.get(document.lotId);
          return (
            <li
              key={`${document.documentId}-${document.lotId}`}
              className="flex min-w-0 items-center justify-between gap-3 px-3 py-2.5"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="break-words font-medium text-sm">
                  {document.partnerName ?? t("lots:trace.noPartner")}
                </div>
                <MetaLine
                  parts={[
                    canReadStock() ? (
                      <Link
                        key="document"
                        to="/dashboard/workspace/$workspaceId/inventory/documents/$documentId"
                        params={{
                          workspaceId,
                          documentId: document.documentId,
                        }}
                        className={TEXT_LINK}
                      >
                        {document.number}
                      </Link>
                    ) : (
                      document.number
                    ),
                    day(document.postingDate),
                    lot && (
                      <LotLink
                        key="lot"
                        workspaceId={workspaceId}
                        lotId={lot.id}
                        number={lot.number}
                        className="font-normal"
                      />
                    ),
                  ]}
                />
              </div>
              {document.quantity && (
                <span className="shrink-0 text-sm tabular-nums">
                  {format(document.quantity, lot?.item.unitCode)}
                </span>
              )}
            </li>
          );
        })}
      </SectionList>
      {cut && (
        <p className="text-muted-foreground text-xs">
          {t("lots:trace.documentsCut")}
        </p>
      )}
    </div>
  );
}
