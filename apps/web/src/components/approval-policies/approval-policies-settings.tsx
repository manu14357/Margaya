import {
  ClipboardCheck,
  MoreHorizontal,
  Pencil,
  PowerOff,
  Trash2,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsSection,
} from "@/components/settings-layout";
import { useRoleLabel } from "@/components/team/invite-role-select";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type {
  ApprovalPolicy,
  ApprovalRecordType,
} from "@/fetchers/approval-policy/approval-policy";
import {
  useDeleteApprovalPolicy,
  useUpdateApprovalPolicy,
} from "@/hooks/mutations/approval-policy/use-approval-policy-mutations";
import { useApprovalPolicies } from "@/hooks/queries/approval-policy/use-approval-policies";
import { cn } from "@/lib/cn";
import { formatNumber } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";
import { toast } from "@/lib/toast";
import { ApprovalPolicyDialog } from "./approval-policy-dialog";
import { RECORD_TYPE_DESCRIPTIONS, RECORD_TYPE_LABELS } from "./record-types";

type Editing = { policy: ApprovalPolicy | null; recordType: string };

/** Settings → Approvals: per record type, the policies that ask for approval. */
export function ApprovalPoliciesSettings({
  workspaceId,
  creating,
  onCreatingChange,
}: {
  workspaceId: string;
  /** The page's "New policy" button opens the dialog through this. */
  creating: boolean;
  onCreatingChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const policies = useApprovalPolicies(workspaceId);
  const update = useUpdateApprovalPolicy(workspaceId);
  const remove = useDeleteApprovalPolicy(workspaceId);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [deleting, setDeleting] = useState<ApprovalPolicy | null>(null);

  const list = policies.data;
  const recordTypes = list?.recordTypes ?? [];
  const dialog: Editing | null =
    editing ??
    (creating && recordTypes[0]
      ? { policy: null, recordType: recordTypes[0].type }
      : null);
  const closeDialog = () => {
    setEditing(null);
    onCreatingChange(false);
  };

  const toggle = (policy: ApprovalPolicy, active: boolean) =>
    update.mutate(
      { policyId: policy.id, json: { active } },
      {
        onSuccess: () => toast.success(t("approvalPolicies:row.toggled")),
        onError: () => toast.error(t("approvalPolicies:form.saveError")),
      },
    );

  const confirmDelete = () => {
    if (!deleting) return;
    remove.mutate(deleting.id, {
      onSuccess: () => {
        setDeleting(null);
        toast.success(t("approvalPolicies:delete.deleted"));
      },
      onError: () => {
        setDeleting(null);
        toast.error(t("approvalPolicies:delete.error"));
      },
    });
  };

  if (policies.isPending) {
    return (
      <div role="status" aria-label={t("approvalPolicies:loading")}>
        <SettingsGroup>
          {[0, 1, 2].map((row) => (
            <div key={row} className="flex items-center gap-3 px-4 py-3">
              <Skeleton className="h-4 flex-1" />
              <Skeleton className="h-5 w-9 rounded-full" />
            </div>
          ))}
        </SettingsGroup>
      </div>
    );
  }
  if (policies.isError || !list) {
    return (
      <SettingsGroup>
        <SettingsGroupMessage tone="error">
          {t("approvalPolicies:loadError")}{" "}
          <Button
            variant="link"
            size="xs"
            onClick={() => void policies.refetch()}
          >
            {t("approvalPolicies:retry")}
          </Button>
        </SettingsGroupMessage>
      </SettingsGroup>
    );
  }

  return (
    <>
      {recordTypes.map((recordType) => (
        <RecordTypeSection
          key={recordType.type}
          recordType={recordType}
          policies={list.policies.filter(
            (policy) => policy.recordType === recordType.type,
          )}
          busy={update.isPending}
          onCreate={() =>
            setEditing({ policy: null, recordType: recordType.type })
          }
          onEdit={(policy) =>
            setEditing({ policy, recordType: policy.recordType })
          }
          onDelete={setDeleting}
          onToggle={toggle}
        />
      ))}

      {dialog && (
        <ApprovalPolicyDialog
          workspaceId={workspaceId}
          policy={dialog.policy}
          recordType={dialog.recordType}
          recordTypes={recordTypes}
          onClose={closeDialog}
        />
      )}

      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("approvalPolicies:delete.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("approvalPolicies:delete.description")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t("approvalPolicies:delete.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={remove.isPending}
              onClick={confirmDelete}
            >
              {t("approvalPolicies:delete.confirm")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RecordTypeSection({
  recordType,
  policies,
  busy,
  onCreate,
  onEdit,
  onDelete,
  onToggle,
}: {
  recordType: ApprovalRecordType;
  policies: ApprovalPolicy[];
  busy: boolean;
  onCreate: () => void;
  onEdit: (policy: ApprovalPolicy) => void;
  onDelete: (policy: ApprovalPolicy) => void;
  onToggle: (policy: ApprovalPolicy, active: boolean) => void;
}) {
  const { t } = useTranslation();
  const labelKey = RECORD_TYPE_LABELS[recordType.type];
  const descriptionKey = RECORD_TYPE_DESCRIPTIONS[recordType.type];
  return (
    <SettingsSection
      title={labelKey ? t(labelKey) : recordType.type}
      description={descriptionKey ? t(descriptionKey) : undefined}
    >
      {!recordType.appEnabled && (
        <Alert variant="warning">
          <PowerOff aria-hidden />
          <AlertDescription>{t("approvalPolicies:moduleOff")}</AlertDescription>
        </Alert>
      )}
      {policies.length === 0 ? (
        <SettingsEmptyState
          icon={<ClipboardCheck aria-hidden />}
          title={t("approvalPolicies:empty.title")}
          description={
            // Only a change request names its own approvers.
            recordType.type === "change_request"
              ? t("approvalPolicies:empty.description")
              : t("approvalPolicies:empty.descriptionNoAsk")
          }
          action={
            <Button size="sm" variant="outline" onClick={onCreate}>
              {t("approvalPolicies:newPolicy")}
            </Button>
          }
        />
      ) : (
        <SettingsGroup>
          <ul aria-label={labelKey ? t(labelKey) : recordType.type}>
            {policies.map((policy) => (
              <PolicyRow
                key={policy.id}
                policy={policy}
                busy={busy}
                onEdit={() => onEdit(policy)}
                onDelete={() => onDelete(policy)}
                onToggle={(active) => onToggle(policy, active)}
              />
            ))}
          </ul>
        </SettingsGroup>
      )}
    </SettingsSection>
  );
}

function PolicyRow({
  policy,
  busy,
  onEdit,
  onDelete,
  onToggle,
}: {
  policy: ApprovalPolicy;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (active: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const roleLabel = useRoleLabel();
  const scope =
    policy.minAmount === null
      ? t("approvalPolicies:row.everyRecord")
      : t("approvalPolicies:row.fromAmount", {
          amount: `${formatNumber(Number(policy.minAmount), undefined, i18n.language)}${
            policy.currency ? ` ${policy.currency}` : ""
          }`,
        });
  const count =
    policy.requiredCount === null
      ? t("approvalPolicies:row.everyone")
      : t("approvalPolicies:row.count", { count: policy.requiredCount });
  return (
    <li className="flex items-start gap-3 border-b px-4 py-3 last:border-b-0">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span
            className={cn(
              "min-w-0 break-words font-medium text-sm",
              !policy.active && "text-muted-foreground",
            )}
          >
            {policy.name}
          </span>
          {!policy.active && (
            <Badge variant="outline" size="sm">
              {t("approvalPolicies:row.off")}
            </Badge>
          )}
        </div>
        <p className="text-muted-foreground text-xs">
          {[
            scope,
            count,
            policy.ordered ? t("approvalPolicies:row.ordered") : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        <ul
          className="flex flex-wrap items-center gap-1.5"
          aria-label={t("approvalPolicies:row.approvers")}
        >
          {policy.approverUsers.map((user) => (
            <li
              key={user.id}
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border bg-card py-0.5 ps-0.5 pe-2 text-xs"
            >
              <Avatar className="size-5">
                {user.image && <AvatarImage src={user.image} alt="" />}
                <AvatarFallback className="text-[9px]">
                  {getInitials(user.name)}
                </AvatarFallback>
              </Avatar>
              <span className="truncate">{user.name}</span>
            </li>
          ))}
          {policy.approverRoles.map((role) => (
            <li key={role}>
              <Badge variant="secondary" size="sm">
                {roleLabel(role)}
              </Badge>
            </li>
          ))}
          {policy.approverDepartments.map((department) => (
            <li key={department.id}>
              <Badge variant="outline" size="sm">
                {department.name}
              </Badge>
            </li>
          ))}
          {policy.approverGroups.map((group) => (
            <li key={group.id}>
              <Badge variant="outline" size="sm">
                <UsersRound aria-hidden className="size-3" />
                <span className="sr-only">
                  {t("approvalPolicies:row.group")}
                </span>
                {group.name}
              </Badge>
            </li>
          ))}
        </ul>
        {policy.removedApproverCount > 0 && (
          <p className="text-warning-foreground text-xs">
            {t("approvalPolicies:row.removedApprovers", {
              count: policy.removedApproverCount,
            })}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Switch
          checked={policy.active}
          disabled={busy}
          onCheckedChange={(next) => onToggle(next)}
          aria-label={
            policy.active
              ? t("approvalPolicies:row.turnOff")
              : t("approvalPolicies:row.turnOn")
          }
        />
        <Menu>
          <MenuTrigger
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="text-muted-foreground hover:text-foreground"
                aria-label={t("approvalPolicies:row.actions", {
                  name: policy.name,
                })}
              />
            }
          >
            <MoreHorizontal aria-hidden />
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={onEdit}>
              <Pencil aria-hidden />
              {t("approvalPolicies:row.edit")}
            </MenuItem>
            <MenuItem variant="destructive" onClick={onDelete}>
              <Trash2 aria-hidden />
              {t("approvalPolicies:row.delete")}
            </MenuItem>
          </MenuPopup>
        </Menu>
      </div>
    </li>
  );
}
