import {
  HardHat,
  KeyRound,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  UserX,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { SettingsRowActions } from "@/components/settings/settings-table";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { useRoleLabel } from "@/components/team/invite-role-select";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  FloorOperator,
  FloorOperatorWithPin,
} from "@/fetchers/floor-operator/floor-operators";
import {
  useRemoveFloorOperator,
  useResetFloorOperatorPin,
  useSetFloorOperatorActive,
} from "@/hooks/mutations/floor-operator/use-floor-operator-mutations";
import { useFloorOperators } from "@/hooks/queries/floor-operator/use-floor-operators";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { FloorOperatorDialog } from "./floor-operator-dialog";
import { FloorOperatorPinDialog } from "./floor-operator-pin-dialog";

/**
 * Workspace settings → Shared devices → Floor operators: people with a PIN
 * and no email who work only on the workspace's shared devices. Managing them
 * takes the member rights; the API checks them on every route.
 */
export function FloorOperatorsSection({
  workspaceId,
  devicesEnabled,
}: {
  workspaceId: string;
  devicesEnabled: boolean;
}) {
  const { t } = useTranslation();
  const { canManageTeam, isCheckingPermissions } = useWorkspacePermission();
  const allowed = !isCheckingPermissions && canManageTeam();
  const { data, isLoading, isError } = useFloorOperators(workspaceId, allowed);
  const [editing, setEditing] = useState<FloorOperator | "new" | null>(null);
  const [pin, setPin] = useState<FloorOperatorWithPin | null>(null);

  if (isCheckingPermissions || !allowed) return null;

  const operators = data?.operators ?? [];
  const addButton = (
    <Button size="sm" onClick={() => setEditing("new")}>
      <Plus aria-hidden />
      {t("floorOperators:list.add")}
    </Button>
  );

  return (
    <SettingsSection
      title={t("floorOperators:list.title")}
      description={t("floorOperators:list.description")}
      actions={operators.length > 0 ? addButton : null}
    >
      {isLoading ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : isError || !data ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("floorOperators:list.loadError")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : operators.length === 0 ? (
        <SettingsEmptyState
          icon={<HardHat />}
          title={t("floorOperators:list.emptyTitle")}
          description={t("floorOperators:list.emptyDescription")}
          action={addButton}
        />
      ) : (
        <SettingsGroup>
          {operators.map((operator) => (
            <OperatorRow
              key={operator.id}
              workspaceId={workspaceId}
              operator={operator}
              onEdit={() => setEditing(operator)}
              onPin={setPin}
            />
          ))}
        </SettingsGroup>
      )}
      {!devicesEnabled && operators.length > 0 ? (
        <p className="text-muted-foreground text-xs">
          {t("floorOperators:list.offNote")}
        </p>
      ) : null}

      <FloorOperatorDialog
        workspaceId={workspaceId}
        operator={editing === "new" ? null : editing}
        open={editing !== null}
        onClose={() => setEditing(null)}
        onCreated={(created) => {
          setEditing(null);
          setPin(created);
        }}
      />
      <FloorOperatorPinDialog result={pin} onClose={() => setPin(null)} />
    </SettingsSection>
  );
}

function OperatorRow({
  workspaceId,
  operator,
  onEdit,
  onPin,
}: {
  workspaceId: string;
  operator: FloorOperator;
  onEdit: () => void;
  onPin: (result: FloorOperatorWithPin) => void;
}) {
  const { t } = useTranslation();
  const roleLabel = useRoleLabel();
  const [confirm, setConfirm] = useState<"pin" | "remove" | null>(null);
  const resetPin = useResetFloorOperatorPin();
  const setActive = useSetFloorOperatorActive();
  const remove = useRemoveFloorOperator();
  const busy = resetPin.isPending || setActive.isPending || remove.isPending;
  const target = { workspaceId, userId: operator.id };

  const status = operator.active ? (
    <Badge variant="success" size="sm">
      {t("floorOperators:status.active")}
    </Badge>
  ) : (
    <Badge variant="outline" size="sm">
      {t("floorOperators:status.deactivated")}
    </Badge>
  );

  const details = [
    roleLabel(operator.role),
    operator.hasBadge
      ? t("floorOperators:list.badgeSet")
      : t("floorOperators:list.noBadge"),
    t("floorOperators:list.added", {
      date: formatDateMedium(new Date(operator.createdAt)),
    }),
  ].join(" · ");

  const run = async (action: () => Promise<unknown>, success: string) => {
    try {
      await action();
      toast.success(success);
    } catch {
      toast.error(t("floorOperators:toast.error"));
    }
  };

  const runResetPin = async () => {
    try {
      onPin(await resetPin.mutateAsync(target));
    } catch {
      toast.error(t("floorOperators:toast.error"));
    }
  };

  return (
    <SettingsRow label={operator.name} badge={status} description={details}>
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        aria-label={t("floorOperators:actions.newPinFor", {
          name: operator.name,
        })}
        onClick={() => setConfirm("pin")}
      >
        <KeyRound aria-hidden />
        {t("floorOperators:actions.newPin")}
      </Button>
      {/* The rest fold into "…", like every settings row with several
          actions, so the row never wraps into a second line of buttons. */}
      <SettingsRowActions
        name={operator.name}
        actions={[
          {
            label: t("floorOperators:actions.edit"),
            icon: <Pencil aria-hidden />,
            disabled: busy,
            onClick: onEdit,
          },
          {
            label: operator.active
              ? t("floorOperators:actions.deactivate")
              : t("floorOperators:actions.reactivate"),
            icon: operator.active ? (
              <UserX aria-hidden />
            ) : (
              <UserCheck aria-hidden />
            ),
            disabled: busy,
            onClick: () =>
              void run(
                () =>
                  setActive.mutateAsync({
                    ...target,
                    active: !operator.active,
                  }),
                operator.active
                  ? t("floorOperators:toast.deactivated")
                  : t("floorOperators:toast.reactivated"),
              ),
          },
          {
            label: t("floorOperators:actions.remove"),
            icon: <Trash2 aria-hidden />,
            destructive: true,
            disabled: busy,
            onClick: () => setConfirm("remove"),
          },
        ]}
      />

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "remove"
                ? t("floorOperators:removeConfirm.title", {
                    name: operator.name,
                  })
                : t("floorOperators:pinConfirm.title", {
                    name: operator.name,
                  })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "remove"
                ? t("floorOperators:removeConfirm.description")
                : t("floorOperators:pinConfirm.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" size="sm" />}>
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  size="sm"
                  variant={confirm === "remove" ? "destructive" : "default"}
                  onClick={() =>
                    void (confirm === "remove"
                      ? run(
                          () => remove.mutateAsync(target),
                          t("floorOperators:toast.removed"),
                        )
                      : runResetPin())
                  }
                />
              }
            >
              {confirm === "remove"
                ? t("floorOperators:removeConfirm.confirm")
                : t("floorOperators:pinConfirm.confirm")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsRow>
  );
}
