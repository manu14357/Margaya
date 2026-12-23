import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { MachineState } from "@/fetchers/maintenance/machines";
import { cn } from "@/lib/cn";

export function useMachineStateLabels(): Record<MachineState, string> {
  const { t } = useTranslation();
  return {
    running: t("maintenance:machines.state.running"),
    idle: t("maintenance:machines.state.idle"),
    down: t("maintenance:machines.state.down"),
    offline: t("maintenance:machines.state.offline"),
  };
}

const DOT: Record<MachineState, string> = {
  running: "bg-(--status-completed)",
  idle: "bg-(--status-started)",
  down: "bg-destructive",
  offline: "bg-(--status-backlog)",
};

/**
 * What a machine says about itself. A fault is the only alarm. "Down" is the
 * work center's own word for a maintenance order that stops it, so a machine
 * says "Fault".
 */
export function MachineStateBadge({
  state,
  className,
}: {
  state: MachineState;
  className?: string;
}) {
  const { t } = useTranslation();
  const label = useMachineStateLabels()[state];
  const named = t("maintenance:machines.stateOf", { state: label });
  return state === "down" ? (
    <Badge variant="error" className={className} title={named}>
      <CircleAlert aria-hidden />
      {label}
    </Badge>
  ) : (
    <Badge
      variant="outline"
      className={cn("gap-1.5 font-medium", className)}
      title={named}
    >
      <span aria-hidden className={cn("size-1.5 rounded-full", DOT[state])} />
      {label}
    </Badge>
  );
}

/** The same on a wall: read from far away, so it scales with the screen. */
export function MachineLine({
  state,
  children,
}: {
  state: MachineState;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const label = useMachineStateLabels()[state];
  return (
    <p
      className={cn(
        "flex flex-wrap items-center gap-x-[0.6em] gap-y-1",
        state === "down" && "font-semibold text-destructive",
      )}
    >
      {state === "down" ? (
        <CircleAlert className="size-[1em]" aria-hidden />
      ) : (
        <span
          aria-hidden
          className={cn("size-[0.6em] rounded-full", DOT[state])}
        />
      )}
      <span>{t("maintenance:machines.stateOf", { state: label })}</span>
      {children && (
        <span className="text-[0.8em] text-muted-foreground">{children}</span>
      )}
    </p>
  );
}
