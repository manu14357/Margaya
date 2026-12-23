import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import InviteRoleSelect from "@/components/team/invite-role-select";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  type FloorOperator,
  type FloorOperatorWithPin,
  floorOperatorErrorCode,
  OPERATOR_BADGE_TAKEN,
  OPERATOR_NAME_TAKEN,
} from "@/fetchers/floor-operator/floor-operators";
import {
  useCreateFloorOperator,
  useUpdateFloorOperator,
} from "@/hooks/mutations/floor-operator/use-floor-operator-mutations";
import useGrantableRoles from "@/hooks/queries/workspace/use-grantable-roles";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { toast } from "@/lib/toast";

const BADGE_MAX_LENGTH = 128;

/**
 * Adds an operator (then shows their PIN once) or edits one: their name,
 * role and badge. Operators never hold owner or admin.
 */
export function FloorOperatorDialog({
  workspaceId,
  operator,
  open,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  /** The operator to edit; null adds a new one. */
  operator: FloorOperator | null;
  open: boolean;
  onClose: () => void;
  onCreated: (result: FloorOperatorWithPin) => void;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const { role: myRole } = useWorkspacePermission();
  const { roles } = useGrantableRoles(workspaceId, myRole);
  const create = useCreateFloorOperator();
  const update = useUpdateFloorOperator();
  const [name, setName] = useState("");
  const [role, setRole] = useState("member");
  const [badgeCode, setBadgeCode] = useState("");
  const [forgetBadge, setForgetBadge] = useState(false);
  const [problem, setProblem] = useState<"name" | "badge" | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(operator?.name ?? "");
    setRole(operator?.role ?? "member");
    setBadgeCode("");
    setForgetBadge(false);
    setProblem(null);
  }, [open, operator]);

  const roleOptions = [
    ...new Set([
      ...roles.filter((option) => option !== "admin" && option !== "owner"),
      role,
    ]),
  ];
  const pending = create.isPending || update.isPending;
  const invalid = !name.trim() || !role;

  const submit = async () => {
    if (invalid) return;
    setProblem(null);
    const badge = badgeCode.trim();
    try {
      if (operator) {
        await update.mutateAsync({
          workspaceId,
          userId: operator.id,
          changes: {
            name: name.trim(),
            role,
            ...(badge
              ? { badgeCode: badge }
              : forgetBadge
                ? { badgeCode: null }
                : {}),
          },
        });
        toast.success(t("floorOperators:toast.saved"));
        onClose();
      } else {
        onCreated(
          await create.mutateAsync({
            workspaceId,
            operator: {
              name: name.trim(),
              role,
              ...(badge ? { badgeCode: badge } : {}),
            },
          }),
        );
      }
    } catch (error) {
      const code = floorOperatorErrorCode(error);
      if (code === OPERATOR_NAME_TAKEN) setProblem("name");
      else if (code === OPERATOR_BADGE_TAKEN) setProblem("badge");
      else toast.error(t("floorOperators:toast.error"));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {operator
                ? t("floorOperators:dialog.editTitle")
                : t("floorOperators:dialog.addTitle")}
            </DialogTitle>
            <DialogDescription>
              {operator
                ? t("floorOperators:dialog.editDescription")
                : t("floorOperators:dialog.addDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-name`}>
                {t("floorOperators:dialog.name")}
              </Label>
              <Input
                id={`${ids}-name`}
                value={name}
                maxLength={80}
                required
                autoFocus
                aria-invalid={problem === "name" || undefined}
                aria-describedby={
                  problem === "name" ? `${ids}-name-error` : undefined
                }
                placeholder={t("floorOperators:dialog.namePlaceholder")}
                onChange={(event) => {
                  setName(event.target.value);
                  if (problem === "name") setProblem(null);
                }}
              />
              {problem === "name" ? (
                <p
                  id={`${ids}-name-error`}
                  role="alert"
                  className="text-destructive text-xs"
                >
                  {t("floorOperators:dialog.nameTaken")}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-role`}>
                {t("floorOperators:dialog.role")}
              </Label>
              <InviteRoleSelect
                id={`${ids}-role`}
                roles={roleOptions}
                value={role}
                onChange={setRole}
                aria-describedby={`${ids}-role-hint`}
              />
              <p
                id={`${ids}-role-hint`}
                className="text-muted-foreground text-xs"
              >
                {t("floorOperators:dialog.roleHint")}
              </p>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${ids}-badge`}>
                {t("floorOperators:dialog.badge")}
              </Label>
              <Input
                id={`${ids}-badge`}
                value={badgeCode}
                maxLength={BADGE_MAX_LENGTH}
                autoComplete="off"
                disabled={forgetBadge}
                aria-invalid={problem === "badge" || undefined}
                aria-describedby={`${ids}-badge-hint`}
                placeholder={
                  operator?.hasBadge
                    ? t("floorOperators:dialog.badgeReplacePlaceholder")
                    : t("floorOperators:dialog.badgePlaceholder")
                }
                onChange={(event) => {
                  setBadgeCode(event.target.value);
                  if (problem === "badge") setProblem(null);
                }}
              />
              <p
                id={`${ids}-badge-hint`}
                className={
                  problem === "badge"
                    ? "text-destructive text-xs"
                    : "text-muted-foreground text-xs"
                }
                role={problem === "badge" ? "alert" : undefined}
              >
                {problem === "badge"
                  ? t("floorOperators:dialog.badgeTaken")
                  : t("floorOperators:dialog.badgeHint")}
              </p>
              {operator?.hasBadge ? (
                <label
                  htmlFor={`${ids}-forget-badge`}
                  className="flex items-center gap-3 text-sm"
                >
                  <Checkbox
                    id={`${ids}-forget-badge`}
                    checked={forgetBadge}
                    onCheckedChange={(value) => {
                      setForgetBadge(Boolean(value));
                      if (value) setBadgeCode("");
                    }}
                  />
                  {t("floorOperators:dialog.forgetBadge")}
                </label>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" disabled={invalid} loading={pending}>
              {operator
                ? t("floorOperators:dialog.save")
                : t("floorOperators:dialog.add")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
