"use client";

import { Factory, Package, Wrench } from "lucide-react";
import { useMemo } from "react";
import { fill, type LandingCopy, useLandingCopy } from "../../copy";
import {
  type DemoScene,
  DemoStage,
  type SceneRenderProps,
  step,
} from "../../demo";
import { cn } from "../../lib/cn";
import {
  type BadgeTone,
  ReplicaCard,
  ReplicaShell,
  ToneBadge,
  TopBar,
} from "../../replica";
import { NoticeToast } from "../../replica/notice-toast";
import {
  CENTER_IDS,
  type CenterState,
  initialPlantState,
  type PlantAction,
  type PlantState,
  plantReducer,
} from "./state";

type Copy = LandingCopy["home"]["manufacturing"]["demo"];

const STATE_TONE: Record<CenterState, BadgeTone> = {
  running: "success",
  idle: "secondary",
  down: "error",
};

const QUEUE = ["frame", "hinge"] as const;

const STATE_DOT: Record<CenterState, string> = {
  running: "bg-success",
  idle: "bg-muted-foreground/50",
  down: "bg-destructive",
};

/**
 * A live shop-floor screen: an operator reports good pieces, which go into
 * stock at once, then a machine stops by itself and raises a maintenance
 * order. Everything on it moves without anyone refreshing.
 */
export function createPlantScene(): DemoScene<PlantState, PlantAction> {
  return {
    id: "plant",
    initialState: initialPlantState,
    reducer: plantReducer,
    script: [
      step.wait(1300),
      step.click("plant-report", { type: "report", good: 10 }),
      step.wait(1900),
      step.set({ type: "settle" }),
      step.wait(900),
      step.set({ type: "machine", id: "cnc", state: "down" }),
      step.wait(1800),
      step.set({ type: "machine", id: "paint", state: "running" }),
      step.wait(1400),
      step.set({ type: "settle" }),
      step.wait(2600),
    ],
    render: (props) => <PlantView {...props} />,
  };
}

function Heading({ children }: { children: string }) {
  return (
    <p className="font-medium text-muted-foreground text-xs uppercase tracking-wide">
      {children}
    </p>
  );
}

function PlantView({
  state,
  dispatch,
  compact,
}: SceneRenderProps<PlantState, PlantAction>) {
  const copy: Copy = useLandingCopy().home.manufacturing.demo;
  const percent = Math.round((state.done / state.total) * 100);
  const finished = state.done >= state.total;
  const down = state.maintenanceFor;

  const order = (
    <ReplicaCard className="gap-3 p-4">
      <div className="flex items-center gap-2">
        <ToneBadge tone="info">{copy.order.number}</ToneBadge>
        <span className="truncate text-muted-foreground text-xs">
          {copy.order.due}
        </span>
      </div>
      <div>
        <p className="font-semibold text-[15px] text-foreground">
          {copy.order.item}
        </p>
        <p className="mt-0.5 truncate text-muted-foreground text-xs">
          {copy.order.operation}
        </p>
      </div>
      <div>
        <p className="font-medium text-foreground text-sm tabular-nums">
          {fill(copy.order.progress, {
            done: state.done,
            total: state.total,
          })}
        </p>
        <div
          aria-hidden
          className="mt-2 h-2 overflow-hidden rounded-full bg-muted"
        >
          <div
            className="h-full rounded-full bg-success transition-[width] duration-700 ease-out motion-reduce:transition-none"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          data-demo="plant-report"
          disabled={finished}
          onClick={() => dispatch({ type: "report", good: 10 })}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center justify-center whitespace-nowrap rounded-lg border border-primary bg-primary px-3 font-medium text-primary-foreground text-xs shadow-primary/24 shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-60"
        >
          {copy.order.report}
        </button>
        {!compact && (
          <span className="inline-flex h-8 shrink-0 items-center rounded-lg border border-input bg-popover px-3 font-medium text-foreground text-xs shadow-xs/5 dark:bg-input/32">
            {copy.order.pause}
          </span>
        )}
      </div>
    </ReplicaCard>
  );

  const stock = (
    <ReplicaCard className="gap-2.5 p-4">
      <Heading>{copy.stock.title}</Heading>
      <div
        className={cn(
          "-mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 transition-colors duration-700",
          state.fresh === "stock" ? "bg-accent/70" : "bg-transparent",
        )}
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-muted">
          <Package aria-hidden className="size-4 text-muted-foreground" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground text-sm">
            {copy.order.item}
          </span>
          <span className="block truncate text-muted-foreground text-xs">
            {copy.stock.lot}
          </span>
        </span>
        <span className="shrink-0 font-medium text-foreground text-sm tabular-nums">
          {fill(copy.stock.inStock, { count: state.inStock })}
        </span>
      </div>
    </ReplicaCard>
  );

  const centers = (
    <ReplicaCard className="gap-1.5 p-4">
      <Heading>{copy.centers.title}</Heading>
      <ul className="mt-1 grid gap-0.5">
        {CENTER_IDS.map((id) => {
          const centerState = state.centers[id];
          return (
            <li
              key={id}
              className={cn(
                "-mx-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors duration-700",
                state.fresh === id ? "bg-accent/70" : "bg-transparent",
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full transition-colors duration-500",
                  STATE_DOT[centerState],
                )}
              />
              <span className="min-w-0 flex-1 truncate text-foreground text-sm">
                {copy.centers.names[id]}
              </span>
              <ToneBadge tone={STATE_TONE[centerState]}>
                {copy.centers.states[centerState]}
              </ToneBadge>
            </li>
          );
        })}
      </ul>
    </ReplicaCard>
  );

  const maintenance = (
    <ReplicaCard
      aria-hidden={!down}
      className={cn(
        "gap-1.5 border-destructive/30 p-4 transition-[opacity,transform] duration-500 ease-out motion-reduce:transition-none",
        down ? "translate-y-0 opacity-100" : "translate-y-2 opacity-0",
      )}
    >
      <div className="flex items-center gap-2">
        <Wrench aria-hidden className="size-4 text-destructive-foreground" />
        <ToneBadge tone="error">{copy.maintenance.number}</ToneBadge>
      </div>
      <p className="font-medium text-foreground text-sm">
        {copy.maintenance.title}
      </p>
      <p className="text-muted-foreground text-xs">{copy.maintenance.by}</p>
    </ReplicaCard>
  );

  // What the work center does next: the plan the floor follows.
  const queue = (
    <ReplicaCard className="gap-1.5 p-4">
      <Heading>{copy.queue.title}</Heading>
      <ul className="mt-1 grid gap-0.5">
        {QUEUE.map((id) => {
          const next = copy.queue.items[id];
          return (
            <li key={id} className="flex items-center gap-2.5 py-1">
              <ToneBadge tone="outline">{next.number}</ToneBadge>
              <span className="min-w-0 flex-1 truncate text-foreground text-sm">
                {next.item}
              </span>
              <span className="shrink-0 text-muted-foreground text-xs tabular-nums">
                {next.start}
              </span>
            </li>
          );
        })}
      </ul>
    </ReplicaCard>
  );

  return (
    <ReplicaShell className="relative">
      <TopBar
        compact
        place={
          <>
            <Factory aria-hidden className="size-4 text-muted-foreground" />
            <span className="truncate">{copy.place}</span>
            {!compact && (
              <span className="truncate font-normal text-muted-foreground">
                · {copy.site}
              </span>
            )}
          </>
        }
        actions={
          <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border px-2 font-medium text-foreground text-xs">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-success/60 motion-reduce:animate-none" />
              <span className="relative inline-flex size-2 rounded-full bg-success" />
            </span>
            {copy.live}
          </span>
        }
      />
      <div
        className={cn(
          "min-h-0 flex-1 gap-3 overflow-hidden bg-sidebar/40 p-4",
          compact
            ? "flex flex-col"
            : "grid grid-cols-[1.2fr_1fr] grid-rows-[auto_auto_1fr]",
        )}
      >
        {compact ? (
          <>
            {order}
            {centers}
            {maintenance}
            {stock}
          </>
        ) : (
          <>
            <div className="flex min-w-0 flex-col gap-3">
              {order}
              {stock}
            </div>
            <div className="flex min-w-0 flex-col gap-3">
              {centers}
              {maintenance}
            </div>
            <div className="col-span-2 min-w-0">{queue}</div>
          </>
        )}
      </div>
      <NoticeToast open={state.toast}>{copy.toast}</NoticeToast>
    </ReplicaShell>
  );
}

/** The live shop-floor demo of the manufacturing section. */
export function PlantFloorDemo({ className }: { className?: string }) {
  const copy = useLandingCopy().home.manufacturing.scene;
  const scene = useMemo(() => createPlantScene(), []);
  return (
    <DemoStage
      scene={scene}
      caption={copy.caption}
      description={copy.description}
      size={{ width: 760, height: 560 }}
      compactSize={{ width: 480, height: 760 }}
      compactBelow={420}
      className={className}
    />
  );
}
