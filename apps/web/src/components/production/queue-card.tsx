import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpToLine,
  ClipboardList,
  ListRestart,
  MapPin,
  MoreHorizontal,
  User,
} from "lucide-react";
import type { ReactNode, Ref } from "react";
import { useTranslation } from "react-i18next";
import { ItemThumb } from "@/components/items/item-thumb";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import useAuth from "@/components/providers/auth-provider/hooks/use-auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  DispatchInput,
  FloorCard,
  FloorWorkCenter,
} from "@/fetchers/production/floor";
import { useGetActiveWorkspaceUsers } from "@/hooks/queries/workspace-users/use-get-active-workspace-users";
import { cn } from "@/lib/cn";
import { DueText, PriorityChip, RunningNow } from "./floor-ui";
import { OperationStatusBadge, QuantityProgress } from "./status";

const NOBODY = "none";

export type Plan = (card: FloorCard, change: DispatchInput) => void;

/** The cards next to this one in its queue; null where there is none. */
export type Neighbours = { above: string | null; below: string | null };

type QueueCardProps = {
  workspaceId: string;
  card: FloorCard;
  /** Names the work center, where the column doesn't. */
  place?: boolean;
  /** The grip and the menu, for people who plan. */
  tools?: ReactNode;
  className?: string;
  ref?: Ref<HTMLDivElement>;
} & React.HTMLAttributes<HTMLDivElement>;

/** An operation on the board: what, how much, when, and who. */
export function QueueCard({
  workspaceId,
  card,
  place,
  tools,
  className,
  ref,
  ...props
}: QueueCardProps) {
  const { t } = useTranslation();
  return (
    <div
      ref={ref}
      className={cn(
        "relative flex min-w-0 flex-col gap-1.5 rounded-lg border border-border/80 bg-card p-2.5 text-sm shadow-xs/5",
        className,
      )}
      data-slot="queue-card"
      {...props}
    >
      <div className="flex items-start justify-between gap-2">
        <ItemThumb workspaceId={workspaceId} picture={card.item.picture} />
        <div className="min-w-0 flex-1">
          <Link
            to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
            params={{ workspaceId, operationId: card.id }}
            draggable={false}
            className="block break-words rounded-sm font-medium leading-snug outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {card.name}
          </Link>
          <span className="block break-words text-muted-foreground">
            {card.item.name}
          </span>
        </div>
        {tools && <div className="-me-1 -mt-1 flex shrink-0">{tools}</div>}
      </div>
      <QuantityProgress
        good={card.goodQuantity}
        scrapped={card.scrappedQuantity}
        target={card.targetQuantity}
        unit={card.item.unit}
      />
      <RunningNow card={card} />
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {/* The column says it already when columns are statuses. */}
        {!place && <OperationStatusBadge status={card.status} />}
        <PriorityChip priority={card.order.priority} />
        {card.rework && (
          <Badge variant="info">{t("production:floor.reworkOperation")}</Badge>
        )}
        <MetaLine
          parts={[
            card.order.number,
            place && (card.workCenter?.name ?? card.workCenterText),
            card.order.dueDate && <DueText key="due" order={card.order} />,
          ].filter((part) => part !== false)}
        />
      </div>
      {card.assignee && (
        <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
          <User aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{card.assignee.name}</span>
        </span>
      )}
    </div>
  );
}

/** Everything a drag does, and who does the work, without a drag. */
export function QueueCardMenu({
  workspaceId,
  card,
  workCenters,
  neighbours,
  onPlan,
}: {
  workspaceId: string;
  card: FloorCard;
  workCenters: readonly FloorWorkCenter[];
  /** Left out where the cards are of several queues. */
  neighbours?: Neighbours;
  onPlan: Plan;
}) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { data: users } = useGetActiveWorkspaceUsers(workspaceId);
  const people = (users?.members ?? [])
    .map((member) => ({
      id: member.userId,
      name: member.user?.name || member.user?.email || member.userId,
    }))
    .sort((a, b) =>
      a.id === user?.id
        ? -1
        : b.id === user?.id
          ? 1
          : a.name.localeCompare(b.name),
    );
  const above = neighbours?.above;
  const below = neighbours?.below;
  const label = t("production:queue.actions", { name: card.name });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="max-w-72">
        {above && (
          <>
            <MenuItem onClick={() => onPlan(card, { position: "first" })}>
              <ArrowUpToLine aria-hidden />
              {t("production:queue.toTop")}
            </MenuItem>
            <MenuItem
              onClick={() => onPlan(card, { position: { before: above } })}
            >
              <ArrowUp aria-hidden />
              {t("production:queue.up")}
            </MenuItem>
          </>
        )}
        {below && (
          <MenuItem
            onClick={() => onPlan(card, { position: { after: below } })}
          >
            <ArrowDown aria-hidden />
            {t("production:queue.down")}
          </MenuItem>
        )}
        {card.ranked && (
          <MenuItem onClick={() => onPlan(card, { position: "auto" })}>
            <ListRestart aria-hidden />
            {t("production:queue.auto")}
          </MenuItem>
        )}
        {(above || below || card.ranked) && <MenuSeparator />}
        <MenuSub>
          <MenuSubTrigger>
            <MapPin aria-hidden />
            {t("production:queue.moveTo")}
          </MenuSubTrigger>
          <MenuSubPopup className="max-w-72">
            <MenuRadioGroup
              value={card.workCenter?.id ?? NOBODY}
              onValueChange={(value: string) =>
                onPlan(card, {
                  workCenterId: value === NOBODY ? null : value,
                })
              }
            >
              {workCenters.map((center) => (
                <MenuRadioItem key={center.id} value={center.id} closeOnClick>
                  {center.name}
                </MenuRadioItem>
              ))}
              <MenuRadioItem value={NOBODY} closeOnClick>
                {t("production:queue.noWorkCenter")}
              </MenuRadioItem>
            </MenuRadioGroup>
          </MenuSubPopup>
        </MenuSub>
        <MenuSub>
          <MenuSubTrigger>
            <User aria-hidden />
            {t("production:queue.assign")}
          </MenuSubTrigger>
          <MenuSubPopup className="max-w-72">
            <MenuRadioGroup
              value={card.assignee?.id ?? NOBODY}
              onValueChange={(value: string) =>
                onPlan(card, { assigneeId: value === NOBODY ? null : value })
              }
            >
              <MenuRadioItem value={NOBODY} closeOnClick>
                {t("production:queue.nobody")}
              </MenuRadioItem>
              {people.map((person) => (
                <MenuRadioItem key={person.id} value={person.id} closeOnClick>
                  {person.id === user?.id
                    ? t("production:queue.me", { name: person.name })
                    : person.name}
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
          </MenuSubPopup>
        </MenuSub>
        <MenuSeparator />
        <MenuItem
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
              params={{ workspaceId, orderId: card.order.id }}
            />
          }
        >
          <ClipboardList aria-hidden />
          {t("production:queue.openOrder", { number: card.order.number })}
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}
