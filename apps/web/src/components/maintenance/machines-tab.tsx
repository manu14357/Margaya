import { Link } from "@tanstack/react-router";
import {
  BookOpen,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  RadioTower,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import { Toggle, ToggleGroup } from "@/components/ui/toggle-group";
import type { Machine } from "@/fetchers/maintenance/machines";
import {
  useDeleteMachine,
  useReplaceMachineKey,
  useUpdateMachine,
} from "@/hooks/mutations/maintenance/use-machine-mutations";
import { useMachines } from "@/hooks/queries/maintenance/use-machines";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatWhen } from "@/lib/maintenance/datetime";
import { toast } from "@/lib/toast";
import { MachineFormDialog, MachineGuideDialog } from "./machine-dialogs";
import { MachineStateBadge } from "./machine-state";
import { MachineTimeReview } from "./machine-time-review";
import {
  ConfirmDelete,
  EmptyState,
  errorText,
  ListRowStatic,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "./maintenance-common";

type Asking = { machine: Machine; what: "key" | "off" | "delete" };

/**
 * Machines that send signals: what each does now, and the running time that
 * waits for someone to say what it was for.
 */
export function MachinesTab({
  workspaceId,
  adding,
  onAddingChange,
}: {
  workspaceId: string;
  /** The "Add machine" dialog; the page's top bar opens it. */
  adding: boolean;
  onAddingChange: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const { canManageMachineSignals } = useWorkspacePermission();
  const manage = canManageMachineSignals();
  const list = useMachines(workspaceId);
  const update = useUpdateMachine(workspaceId);
  const replaceKey = useReplaceMachineKey(workspaceId);
  const remove = useDeleteMachine(workspaceId);
  const [reviewing, setReviewing] = useState(false);
  const [editing, setEditing] = useState<Machine | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const [key, setKey] = useState<string | null>(null);
  const [guide, setGuide] = useState(false);
  const items = list.data?.items ?? [];
  const openTime = list.data?.openTime ?? 0;

  const turn = async (machine: Machine, active: boolean) => {
    try {
      await update.mutateAsync({ id: machine.id, json: { active } });
      setAsking(null);
    } catch (caught) {
      toast.error(errorText(caught, t("maintenance:machines.form.saveError")));
    }
  };
  const confirmed = async ({ machine, what }: Asking) => {
    if (what === "off") return turn(machine, false);
    try {
      if (what === "key") {
        const answer = await replaceKey.mutateAsync(machine.id);
        setAsking(null);
        setKey(answer.key);
      } else {
        await remove.mutateAsync(machine.id);
        setAsking(null);
        toast.success(
          t("maintenance:workCenters.deleted", { name: machine.name }),
        );
      }
    } catch (caught) {
      toast.error(
        errorText(
          caught,
          what === "key"
            ? t("maintenance:machines.key.replaceError")
            : t("maintenance:machines.deleteError"),
        ),
      );
    }
  };
  const question = {
    key: {
      title: t("maintenance:machines.key.replaceTitle", {
        name: asking?.machine.name,
      }),
      action: t("maintenance:machines.key.replace"),
      description: t("maintenance:machines.key.replaceDescription"),
    },
    off: {
      title: t("maintenance:machines.offTitle", { name: asking?.machine.name }),
      action: t("maintenance:machines.turnOff"),
      description: t("maintenance:machines.offDescription"),
    },
    delete: {
      title: undefined,
      action: undefined,
      description: t("maintenance:machines.deleteDescription"),
    },
  }[asking?.what ?? "delete"];

  let content: React.ReactNode;
  if (reviewing && manage) {
    content = <MachineTimeReview workspaceId={workspaceId} />;
  } else if (list.isPending) {
    content = <RowsSkeleton />;
  } else if (list.isError) {
    content = <LoadError onRetry={() => void list.refetch()} />;
  } else if (items.length === 0) {
    content = (
      <EmptyState
        icon={<RadioTower aria-hidden />}
        title={t("maintenance:machines.emptyTitle")}
        description={t("maintenance:machines.emptyDescription")}
        action={
          manage ? (
            <Button size="sm" onClick={() => onAddingChange(true)}>
              <Plus aria-hidden />
              {t("maintenance:machines.add")}
            </Button>
          ) : undefined
        }
      />
    );
  } else {
    content = (
      <ListRows label={t("maintenance:tabs.machines")}>
        {items.map((machine) => (
          <li key={machine.id}>
            <ListRowStatic
              title={
                <Link
                  to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
                  params={{ workspaceId, workCenterId: machine.workCenter.id }}
                  className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {machine.workCenter.name}
                </Link>
              }
              muted={!machine.active}
              meta={
                <>
                  {machine.active ? (
                    <MachineStateBadge state={machine.state} />
                  ) : (
                    <Badge variant="secondary">
                      {t("maintenance:machines.turnedOff")}
                    </Badge>
                  )}
                  {machine.problem && machine.active && (
                    <Badge variant="warning">
                      {machine.problem.kind === "clock_ahead"
                        ? t("maintenance:machines.problem.clockAhead")
                        : t("maintenance:machines.problem.tooOld")}
                    </Badge>
                  )}
                  <MetaLine
                    parts={[
                      machine.name,
                      machine.workCenter.siteName,
                      machine.lastSignalAt
                        ? t("maintenance:machines.lastSignal", {
                            time: formatWhen(
                              machine.lastSignalAt,
                              i18n.language,
                            ),
                          })
                        : t("maintenance:machines.noSignal"),
                      machine.keyPrefix && (
                        <span className="font-mono">{`${machine.keyPrefix}…`}</span>
                      ),
                    ]}
                  />
                </>
              }
              actions={
                manage ? (
                  <MachineMenu
                    machine={machine}
                    onEdit={() => setEditing(machine)}
                    onTurnOn={() => void turn(machine, true)}
                    onAsk={(what) => setAsking({ machine, what })}
                  />
                ) : undefined
              }
            />
          </li>
        ))}
      </ListRows>
    );
  }

  return (
    <div className="flex min-h-full flex-col">
      <ListToolbar
        trailing={
          manage ? (
            <Button variant="ghost" size="xs" onClick={() => setGuide(true)}>
              <BookOpen aria-hidden />
              {t("maintenance:machines.guide.title")}
            </Button>
          ) : undefined
        }
      >
        {manage ? (
          <ToggleGroup
            size="sm"
            variant="outline"
            aria-label={t("maintenance:machines.show")}
            value={[reviewing ? "time" : "machines"]}
            onValueChange={([next]) => next && setReviewing(next === "time")}
          >
            <Toggle value="machines" className="px-2 text-xs">
              {t("maintenance:tabs.machines")}
            </Toggle>
            <Toggle value="time" className="px-2 text-xs">
              {openTime > 0
                ? t("maintenance:machines.time.titleCount", { count: openTime })
                : t("maintenance:machines.time.title")}
            </Toggle>
          </ToggleGroup>
        ) : (
          <p className="py-1 text-muted-foreground text-xs">
            {t("maintenance:machines.hint")}
          </p>
        )}
      </ListToolbar>
      {content}
      <MachineFormDialog
        workspaceId={workspaceId}
        machine={editing}
        taken={items
          .filter((machine) => machine.active)
          .map((machine) => machine.workCenter.id)}
        requestsPossible={list.data?.requestsPossible ?? false}
        open={editing !== null || (adding && manage)}
        onOpenChange={(open) => {
          if (open) return;
          setEditing(null);
          onAddingChange(false);
        }}
        onCreated={setKey}
      />
      <MachineGuideDialog
        machineKey={key}
        open={key !== null || guide}
        onClose={() => {
          setKey(null);
          setGuide(false);
        }}
      />
      <ConfirmDelete
        name={asking?.machine.name ?? ""}
        {...question}
        open={asking !== null}
        onOpenChange={(open) => (open ? undefined : setAsking(null))}
        onConfirm={() => asking && void confirmed(asking)}
        pending={remove.isPending || replaceKey.isPending || update.isPending}
      />
    </div>
  );
}

function MachineMenu({
  machine,
  onEdit,
  onTurnOn,
  onAsk,
}: {
  machine: Machine;
  onEdit: () => void;
  onTurnOn: () => void;
  onAsk: (what: Asking["what"]) => void;
}) {
  const { t } = useTranslation();
  const label = t("maintenance:common.actionsFor", {
    name: machine.workCenter.name,
  });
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
      <MenuPopup align="end">
        <MenuItem onClick={onEdit}>
          <Pencil aria-hidden />
          {t("maintenance:common.edit")}
        </MenuItem>
        <MenuItem onClick={() => onAsk("key")}>
          <KeyRound aria-hidden />
          {t("maintenance:machines.key.replace")}
        </MenuItem>
        <MenuItem onClick={machine.active ? () => onAsk("off") : onTurnOn}>
          <Power aria-hidden />
          {machine.active
            ? t("maintenance:machines.turnOff")
            : t("maintenance:machines.turnOn")}
        </MenuItem>
        {/* One that sent signals keeps its history; it is turned off. */}
        {!machine.lastSignalAt && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={() => onAsk("delete")}>
              <Trash2 aria-hidden />
              {t("maintenance:common.delete")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
