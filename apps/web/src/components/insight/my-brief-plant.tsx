import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useDay } from "@/components/material-planning/planning-words";
import type { MyBrief } from "@/fetchers/insight/insight";

type PlantSection = MyBrief["plant"][number];
type PlantItem = PlantSection["items"][number];

const TITLES = {
  late_work_orders: "insight:myBrief.plant.lateWorkOrders",
  late_sales_orders: "insight:myBrief.plant.lateSalesOrders",
  late_deliveries: "insight:myBrief.plant.lateDeliveries",
  order_now: "insight:myBrief.plant.orderNow",
  below_minimum: "insight:myBrief.plant.belowMinimum",
  approvals: "insight:myBrief.plant.approvals",
} as const satisfies Record<PlantSection["kind"], string>;

const DATES = {
  late_work_orders: "insight:myBrief.plant.due",
  late_sales_orders: "insight:myBrief.plant.due",
  late_deliveries: "insight:myBrief.plant.due",
  order_now: "insight:myBrief.plant.by",
  below_minimum: "insight:myBrief.plant.since",
  approvals: "insight:myBrief.plant.due",
} as const satisfies Record<PlantSection["kind"], string>;

/** A list of one section, and how many more there are. */
export function BriefGroup({
  title,
  total,
  shown,
  children,
}: {
  title: string;
  total: number;
  shown: number;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  if (total === 0) return null;
  return (
    <div className="space-y-1">
      <h3 className="font-medium text-muted-foreground text-xs">{title}</h3>
      <ul className="space-y-1 text-sm">{children}</ul>
      {total > shown && (
        <p className="text-muted-foreground text-xs">
          {t("insight:myBrief.more", { count: total - shown })}
        </p>
      )}
    </div>
  );
}

/** What is late, short or waiting in the plant's apps this person reads. */
export function PlantBrief({
  workspaceId,
  sections,
  onOpenTask,
}: {
  workspaceId: string;
  sections: MyBrief["plant"];
  onOpenTask: (taskId: string, projectId: string) => void;
}) {
  const { t } = useTranslation();
  const day = useDay();
  return sections.map(({ kind, total, items }) => (
    <BriefGroup
      key={kind}
      title={t(TITLES[kind], { total })}
      total={total}
      shown={items.length}
    >
      {items.map((item) => (
        <li
          key={`${item.type}-${item.id}`}
          className="flex min-w-0 items-center gap-2"
        >
          <PlantLink
            workspaceId={workspaceId}
            item={item}
            onOpenTask={onOpenTask}
          />
          {item.date && (
            <span className="max-w-[45%] shrink-0 truncate text-muted-foreground text-xs">
              {t(DATES[kind], { day: day(item.date) })}
            </span>
          )}
        </li>
      ))}
    </BriefGroup>
  ));
}

function PlantLink({
  workspaceId,
  item,
  onOpenTask,
}: {
  workspaceId: string;
  item: PlantItem;
  onOpenTask: (taskId: string, projectId: string) => void;
}) {
  const className =
    "flex min-w-0 flex-1 items-center gap-2 text-left hover:underline";
  const text = (
    <>
      <span className="shrink-0 font-mono text-muted-foreground text-xs">
        {item.number}
      </span>
      <span className="truncate">{item.title}</span>
    </>
  );
  switch (item.type) {
    case "work_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
          params={{ workspaceId, orderId: item.id }}
          className={className}
        >
          {text}
        </Link>
      );
    case "sales_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
          params={{ workspaceId, orderId: item.id }}
          className={className}
        >
          {text}
        </Link>
      );
    case "purchase_order":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
          params={{ workspaceId, orderId: item.id }}
          className={className}
        >
          {text}
        </Link>
      );
    case "planning_action":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/planning"
          params={{ workspaceId }}
          search={{ tab: undefined }}
          className={className}
        >
          {text}
        </Link>
      );
    case "item":
      return (
        <Link
          to="/dashboard/workspace/$workspaceId/items/item/$itemId"
          params={{ workspaceId, itemId: item.id }}
          className={className}
        >
          {text}
        </Link>
      );
    case "task":
      return item.projectId ? (
        <button
          type="button"
          className={className}
          onClick={() => onOpenTask(item.id, item.projectId as string)}
        >
          {text}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2">{text}</span>
      );
  }
}

const PAGES = {
  work_order: "production/orders",
  sales_order: "sales/orders",
  purchase_order: "purchasing/orders",
} as const;

/** The orders and tasks a summary may name, so their numbers become links in it. */
export function plantCitations(
  workspaceId: string,
  sections: MyBrief["plant"],
): { key: string; url: string }[] {
  const base = `/dashboard/workspace/${workspaceId}`;
  return sections.flatMap(({ items }) =>
    items.flatMap(({ type, id, number, projectId }) =>
      type === "task" && projectId
        ? [{ key: number, url: `${base}/project/${projectId}/task/${id}` }]
        : type in PAGES
          ? [
              {
                key: number,
                url: `${base}/${PAGES[type as keyof typeof PAGES]}/${id}`,
              },
            ]
          : [],
    ),
  );
}
