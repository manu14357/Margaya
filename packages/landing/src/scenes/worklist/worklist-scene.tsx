"use client";

import {
  CalendarClock,
  ChevronsUpDown,
  ClipboardList,
  ListChecks,
  Play,
} from "lucide-react";
import { useMemo } from "react";
import { fill, useLandingCopy } from "../../copy";
import {
  type DemoScene,
  DemoStage,
  type SceneRenderProps,
  step,
} from "../../demo";
import {
  type BadgeTone,
  ReplicaButton,
  ReplicaShell,
  ToneBadge,
  TopBar,
  ViewTabs,
} from "../../replica";
import { NoticeToast } from "../../replica/notice-toast";
import {
  initialWorklistState,
  type SuggestionKind,
  type WorklistAction,
  type WorklistState,
  worklistReducer,
} from "./state";

const KIND_TONE: Record<SuggestionKind, BadgeTone> = {
  order: "info",
  make: "success",
  expedite: "warning",
  defer: "secondary",
};

/**
 * The planner's worklist: what to buy, make or bring forward, each with its
 * reason. A person turns one suggestion into a draft order.
 */
export function createWorklistScene(): DemoScene<
  WorklistState,
  WorklistAction
> {
  return {
    id: "worklist",
    initialState: initialWorklistState,
    reducer: worklistReducer,
    script: [
      step.wait(1600),
      step.click("worklist-accept-bracket", { type: "accept", id: "bracket" }),
      step.wait(2600),
      step.set({ type: "settle" }),
      step.wait(1400),
    ],
    render: (props) => <WorklistView {...props} />,
  };
}

function WorklistView({
  state,
  dispatch,
  compact,
}: SceneRenderProps<WorklistState, WorklistAction>) {
  const copy = useLandingCopy().demo.worklist;
  return (
    <ReplicaShell className="relative">
      <TopBar
        compact
        place={
          <>
            <ListChecks
              aria-hidden
              className="size-4 shrink-0 text-(--area-planning)"
            />
            <span className="truncate">{copy.place}</span>
          </>
        }
        actions={
          <ReplicaButton variant="primary" icon={Play}>
            {copy.run}
          </ReplicaButton>
        }
      />
      <ViewTabs
        active="worklist"
        tabs={[
          { id: "worklist", label: copy.tabs.worklist, icon: ListChecks },
          { id: "planned", label: copy.tabs.planned, icon: ClipboardList },
          { id: "demand", label: copy.tabs.demand, icon: CalendarClock },
        ]}
      />
      <div className="flex h-11 shrink-0 items-center gap-3 border-border/80 border-b px-4 text-xs">
        <span className="inline-flex h-7 items-center gap-2 rounded-lg border border-input bg-popover px-2.5 text-foreground tabular-nums shadow-xs/5 dark:bg-input/32">
          {fill(copy.open, { count: state.open.length })}
          <ChevronsUpDown aria-hidden className="size-3.5 opacity-70" />
        </span>
        <span className="ms-auto truncate text-muted-foreground">
          {copy.lastRun}
        </span>
      </div>
      <ul className="min-h-0 flex-1 overflow-hidden">
        {state.open.map(({ id, kind, item, quantity }) => {
          const line = copy.items[id];
          return (
            <li
              key={id}
              className="flex items-start gap-3 border-border/70 border-b px-4 py-3.5"
            >
              <div className="min-w-0 flex-1">
                <p className="flex min-w-0 items-center gap-2">
                  <ToneBadge tone={KIND_TONE[kind]}>
                    {copy.kinds[kind]}
                  </ToneBadge>
                  {!compact && (
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {item}
                    </span>
                  )}
                  <span className="truncate font-medium text-foreground text-sm">
                    {line.name}
                  </span>
                  <span className="shrink-0 text-foreground text-sm tabular-nums">
                    {fill(copy.pieces, { count: quantity })}
                  </span>
                </p>
                <p className="mt-1.5 text-[13px] text-foreground leading-snug">
                  {line.why}
                </p>
                <p className="mt-1 text-muted-foreground text-xs tabular-nums">
                  {line.due}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  data-demo={`worklist-accept-${id}`}
                  onClick={() => dispatch({ type: "accept", id })}
                  className="inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded-lg border border-input bg-popover px-2.5 font-medium text-foreground text-xs shadow-xs/5 outline-none focus-visible:ring-2 focus-visible:ring-ring dark:bg-input/32"
                >
                  {kind === "order" || kind === "make"
                    ? copy.create
                    : copy.apply}
                </button>
                {!compact && (
                  <button
                    type="button"
                    onClick={() => dispatch({ type: "dismiss", id })}
                    className="inline-flex h-7 cursor-pointer items-center whitespace-nowrap rounded-lg px-2.5 font-medium text-foreground text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {copy.dismiss}
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <NoticeToast open={state.toast}>{copy.toast}</NoticeToast>
    </ReplicaShell>
  );
}

/** The planning worklist demo, ready to drop into a section. */
export function WorklistDemo({ className }: { className?: string }) {
  const copy = useLandingCopy().scenes.worklist;
  const scene = useMemo(() => createWorklistScene(), []);
  return (
    <DemoStage
      scene={scene}
      caption={copy.caption}
      description={copy.description}
      size={{ width: 960, height: 600 }}
      compactSize={{ width: 560, height: 700 }}
      className={className}
    />
  );
}
