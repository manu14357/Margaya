import { DEFAULT_ROLE_NAMES } from "@margaya/permissions";
import { Link } from "@tanstack/react-router";
import {
  CopyIcon,
  EllipsisIcon,
  MailIcon,
  ShieldIcon,
  TrashIcon,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { withoutAgents } from "@/components/ai/agents/use-agent-ids";
import useCancelInvitation from "@/hooks/mutations/workspace-user/use-cancel-invitation";
import useDeleteWorkspaceUser from "@/hooks/mutations/workspace-user/use-delete-workspace-user";
import useUpdateInvitationRole from "@/hooks/mutations/workspace-user/use-update-invitation-role";
import useUpdateWorkspaceUserRole from "@/hooks/mutations/workspace-user/use-update-workspace-user-role";
import { useAgentUserIds } from "@/hooks/queries/ai/use-agents";
import useGrantableRoles from "@/hooks/queries/workspace/use-grantable-roles";
import useWorkspaceRoles from "@/hooks/queries/workspace/use-workspace-roles";
import { useCopyInvitationLink } from "@/hooks/use-copy-invitation-link";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { isFloorOperatorEmail } from "@/lib/floor-operator";
import { formatDateMedium } from "@/lib/format";
import { getInitials } from "@/lib/get-initials";
import { toast } from "@/lib/toast";
import type {
  WorkspaceUser,
  WorkspaceUserInvitation,
} from "@/types/workspace-user";
import { useAuth } from "../providers/auth-provider/hooks/use-auth";
import {
  SettingsTable,
  SettingsTableBody,
  SettingsTableCell,
  SettingsTableHead,
  SettingsTableHeader,
  SettingsTableMeta,
  SettingsTableRow,
} from "../settings/settings-table";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "../ui/avatar";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { CompactDate } from "../ui/compact-date";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { TruncatedText } from "../ui/truncated-text";
import InviteRoleSelect from "./invite-role-select";

type Props = {
  workspaceId: string;
  invitations: WorkspaceUserInvitation[];
  users: WorkspaceUser[];
};

// Stable per-user pastel for the avatar fallback. Picks one of a curated set
// of Tailwind tone pairs from a cheap string hash so the same user keeps the
// same color across re-renders without server-side state.
const AVATAR_TONES = [
  "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  "bg-amber-500/15 text-amber-600 dark:text-amber-300",
  "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  "bg-violet-500/15 text-violet-600 dark:text-violet-300",
  "bg-indigo-500/15 text-indigo-600 dark:text-indigo-300",
] as const;

// Names that are NOT "truly custom": viewer/member/admin are seeded as
// editable workspace_role rows on every workspace creation, and owner is a
// static built-in. The Select already lists them as built-ins, so we filter
// them out of the custom-roles tail to avoid duplicate options.
const RESERVED_ROLE_NAMES = new Set<string>([
  ...DEFAULT_ROLE_NAMES,
  "owner",
  "guest",
]);

function toneFor(value: string): string {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash << 5) - hash + value.charCodeAt(i);
    hash |= 0;
  }
  return AVATAR_TONES[Math.abs(hash) % AVATAR_TONES.length];
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function MembersTable({ workspaceId, invitations, users }: Props) {
  const { t } = useTranslation();
  const [memberToDelete, setMemberToDelete] = useState<WorkspaceUser | null>(
    null,
  );
  const [invitationToCancel, setInvitationToCancel] =
    useState<WorkspaceUserInvitation | null>(null);

  const { user: currentUser } = useAuth();
  const { mutateAsync: deleteWorkspaceUser, isPending: isDeleting } =
    useDeleteWorkspaceUser();
  const { mutateAsync: cancelInvitation, isPending: isCancelling } =
    useCancelInvitation();
  const { mutateAsync: updateMemberRole } = useUpdateWorkspaceUserRole();
  const { copy: copyInvitationLink } = useCopyInvitationLink();
  const { data: allWorkspaceRoles = [] } = useWorkspaceRoles(workspaceId);
  const { mutateAsync: updateInvitationRole } = useUpdateInvitationRole();
  const {
    canManageTeam,
    canRemoveMembers,
    canInviteUsers,
    canManageInvitations,
    role: myRole,
  } = useWorkspacePermission();
  const canChangeRoles = Boolean(canManageTeam());
  const canRemove = Boolean(canRemoveMembers());
  const canInvite = Boolean(canInviteUsers());
  const canEditInvitations = Boolean(canManageInvitations());
  // Pending invitations take a role control only when both their current
  // role and the choices are within the viewer's own (the API checks too).
  const { roles: grantable } = useGrantableRoles(workspaceId, myRole);

  const customRoles = allWorkspaceRoles.filter(
    (role) => !RESERVED_ROLE_NAMES.has(role.role),
  );

  // Owner first, then everyone else (stable on ties so the original
  // listMembers order is preserved within each group).
  // People only: agents are managed in Settings → Agents.
  const agentIds = useAgentUserIds(workspaceId);
  const sortedUsers = withoutAgents(users, agentIds, (u) => u.userId).sort(
    (a, b) => {
      if (a.role === b.role) return 0;
      if (a.role === "owner") return -1;
      if (b.role === "owner") return 1;
      return 0;
    },
  );

  const pendingInvitations = invitations.filter(
    (inv) => inv.status !== "accepted" && inv.status !== "canceled",
  );

  const handleChangeRole = async (member: WorkspaceUser, role: string) => {
    if (role === member.role) return;
    try {
      await updateMemberRole({ workspaceId, memberId: member.id, role });
      toast.success(t("team:membersTable.roleUpdateSuccess"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("team:membersTable.roleUpdateError"),
      );
    }
  };

  const handleChangeInvitationRole = async (
    invitation: WorkspaceUserInvitation,
    role: string,
  ) => {
    if (role === invitation.role) return;
    try {
      await updateInvitationRole({
        workspaceId,
        invitationId: invitation.id,
        role,
      });
      toast.success(t("team:membersTable.invitationRoleUpdateSuccess"));
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t("team:membersTable.roleUpdateError"),
      );
    }
  };

  const handleDeleteMember = async () => {
    if (!memberToDelete) return;
    try {
      await deleteWorkspaceUser({
        workspaceId,
        // The membership id when the email is hidden from this viewer.
        userId: memberToDelete.user.email || memberToDelete.id,
      });
      toast.success(t("team:membersTable.removeSuccess"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("team:membersTable.removeError"),
      );
    } finally {
      setMemberToDelete(null);
    }
  };

  const handleCancelInvitation = async () => {
    if (!invitationToCancel) return;
    try {
      await cancelInvitation({
        invitationId: invitationToCancel.id,
        workspaceId,
      });
      toast.success(t("team:membersTable.cancelInviteSuccess"));
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t("team:membersTable.cancelInviteError"),
      );
    } finally {
      setInvitationToCancel(null);
    }
  };

  return (
    <>
      <SettingsTable>
        <SettingsTableHeader>
          <SettingsTableRow>
            <SettingsTableHead className="ps-4">
              {t("team:membersTable.columns.name", {
                defaultValue: "Member",
              })}
            </SettingsTableHead>
            <SettingsTableHead className="w-40">
              {t("team:membersTable.columns.role", { defaultValue: "Role" })}
            </SettingsTableHead>
            <SettingsTableHead className="w-32" hideBelow="md">
              {t("team:membersTable.columns.joined", {
                defaultValue: "Joined",
              })}
            </SettingsTableHead>
            <SettingsTableHead className="w-14">
              <span className="sr-only">{t("settings:table.actions")}</span>
            </SettingsTableHead>
          </SettingsTableRow>
        </SettingsTableHeader>
        <SettingsTableBody>
          {sortedUsers.map((member) => {
            const isSelf = currentUser?.id === member.userId;
            const showRoleSelect =
              canChangeRoles && !isSelf && member.role !== "owner";
            // The email is left out when the workspace shows emails to
            // admins only, so it can't be the row's identity.
            const tone = toneFor(member.user.email || member.userId);
            return (
              <SettingsTableRow key={member.userId}>
                <SettingsTableCell kind="primary" className="ps-4">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar className={cn("size-8 shrink-0", tone)}>
                      <AvatarImage
                        src={member.user.image ?? ""}
                        alt={member.user.name ?? ""}
                      />
                      <AvatarFallback className="bg-transparent text-[11px] font-medium">
                        {getInitials(member.user.name)}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link
                          to="/dashboard/workspace/$workspaceId/profile/$userId"
                          params={{ workspaceId, userId: member.userId }}
                          className="min-w-0 truncate font-medium text-sm hover:underline pointer-coarse:-my-1.5 pointer-coarse:py-1.5"
                        >
                          {member.user.name}
                        </Link>
                        {isSelf ? (
                          <span className="shrink-0 text-muted-foreground text-xs">
                            ({t("team:members.you", { defaultValue: "You" })})
                          </span>
                        ) : null}
                      </div>
                      {isFloorOperatorEmail(member.user.email) ? (
                        <span className="truncate text-muted-foreground text-xs">
                          {t("team:membersTable.floorOperator")}
                        </span>
                      ) : member.user.email ? (
                        <TruncatedText
                          text={member.user.email}
                          middle
                          className="text-muted-foreground text-xs"
                        />
                      ) : null}
                      {member.createdAt ? (
                        <SettingsTableMeta hideAbove="md">
                          <span>
                            {t("team:membersTable.columns.joined", {
                              defaultValue: "Joined",
                            })}{" "}
                            <CompactDate value={member.createdAt} />
                          </span>
                        </SettingsTableMeta>
                      ) : null}
                    </div>
                  </div>
                </SettingsTableCell>
                <SettingsTableCell
                  label={t("team:membersTable.columns.role", {
                    defaultValue: "Role",
                  })}
                >
                  {member.role === "owner" ? (
                    <Badge variant="outline" className="gap-1">
                      <ShieldIcon className="size-3" />
                      {t("team:roles.owner", { defaultValue: "Owner" })}
                    </Badge>
                  ) : showRoleSelect ? (
                    <Select
                      value={member.role}
                      onValueChange={(value) => {
                        if (typeof value === "string" && value) {
                          handleChangeRole(member, value);
                        }
                      }}
                    >
                      <SelectTrigger size="sm" className="h-8 w-32">
                        <SelectValue>
                          {t(`team:roles.${member.role}`, {
                            defaultValue: capitalize(member.role),
                          })}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="viewer">
                          {t("team:roles.viewer", { defaultValue: "Viewer" })}
                        </SelectItem>
                        <SelectItem value="member">
                          {t("team:roles.member", { defaultValue: "Member" })}
                        </SelectItem>
                        <SelectItem value="admin">
                          {t("team:roles.admin", { defaultValue: "Admin" })}
                        </SelectItem>
                        <SelectItem value="guest">
                          {t("team:roles.guest", { defaultValue: "Guest" })}
                        </SelectItem>
                        {/* Owner is intentionally NOT offered here: the better-auth
                            organization plugin requires an explicit ownership
                            transfer flow (a workspace must have exactly one owner).
                            That UI lives in workspace settings (TODO). */}
                        {customRoles.map((r) => (
                          <SelectItem key={r.id} value={r.role}>
                            {capitalize(r.role)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Badge variant="secondary" className="capitalize">
                      {t(`team:roles.${member.role}`, {
                        defaultValue: capitalize(member.role),
                      })}
                    </Badge>
                  )}
                </SettingsTableCell>
                <SettingsTableCell
                  hideBelow="md"
                  className="text-muted-foreground"
                >
                  {member.createdAt ? (
                    <CompactDate value={member.createdAt} />
                  ) : (
                    "–"
                  )}
                </SettingsTableCell>
                <SettingsTableCell kind="actions">
                  {!isSelf && canRemove ? (
                    <Menu>
                      <MenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-muted-foreground"
                            aria-label={t("team:membersTable.ariaRemoveMember")}
                          />
                        }
                      >
                        <EllipsisIcon className="size-4" />
                      </MenuTrigger>
                      <MenuPopup align="end">
                        <MenuItem onClick={() => setMemberToDelete(member)}>
                          <TrashIcon className="size-4" />
                          {t("team:membersTable.removeMember")}
                        </MenuItem>
                      </MenuPopup>
                    </Menu>
                  ) : null}
                </SettingsTableCell>
              </SettingsTableRow>
            );
          })}

          {pendingInvitations.map((invitation) => (
            <SettingsTableRow key={`invite-${invitation.id}`}>
              <SettingsTableCell kind="primary" className="ps-4">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">
                    <MailIcon className="size-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-2">
                      <TruncatedText
                        text={invitation.email}
                        middle
                        className="font-medium text-sm"
                      />
                      <Badge
                        variant="outline"
                        size="sm"
                        className="shrink-0 font-mono text-[9px] uppercase tracking-wider"
                      >
                        {t("team:invitations.pendingBadge", {
                          defaultValue: "pending",
                        })}
                      </Badge>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {invitation.expiresAt
                        ? t("team:invitations.expires", {
                            defaultValue: "Expires {{date}}",
                            date: formatDateMedium(invitation.expiresAt),
                          })
                        : "–"}
                    </div>
                  </div>
                </div>
              </SettingsTableCell>
              <SettingsTableCell
                label={t("team:membersTable.columns.role", {
                  defaultValue: "Role",
                })}
              >
                {canEditInvitations &&
                grantable.includes(invitation.role) &&
                grantable.length > 1 ? (
                  <InviteRoleSelect
                    roles={grantable}
                    value={invitation.role}
                    onChange={(role) =>
                      handleChangeInvitationRole(invitation, role)
                    }
                    size="sm"
                    className="h-8 w-32"
                    aria-label={t("team:membersTable.ariaInvitationRole", {
                      email: invitation.email,
                    })}
                  />
                ) : (
                  <Badge variant="outline" className="capitalize">
                    {t(`team:roles.${invitation.role}`, {
                      defaultValue: capitalize(invitation.role),
                    })}
                  </Badge>
                )}
              </SettingsTableCell>
              <SettingsTableCell
                hideBelow="md"
                className="text-muted-foreground"
              >
                –
              </SettingsTableCell>
              <SettingsTableCell kind="actions">
                {canInvite ? (
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground"
                          aria-label={t(
                            "team:membersTable.ariaInvitationActions",
                          )}
                        />
                      }
                    >
                      <EllipsisIcon className="size-4" />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        onClick={() => copyInvitationLink(invitation.id)}
                      >
                        <CopyIcon className="size-4" />
                        {t("team:invitations.copyLink")}
                      </MenuItem>
                      <MenuItem
                        onClick={() => setInvitationToCancel(invitation)}
                      >
                        <TrashIcon className="size-4" />
                        {t("team:membersTable.cancelInvitation")}
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                ) : null}
              </SettingsTableCell>
            </SettingsTableRow>
          ))}

          {users.length === 0 && pendingInvitations.length === 0 ? (
            <SettingsTableRow>
              <SettingsTableCell colSpan={4} className="py-16 text-center">
                <div className="flex flex-col items-center gap-2 text-muted-foreground">
                  <p className="text-sm font-medium text-foreground">
                    {t("team:membersTable.emptyTitle")}
                  </p>
                  <p className="text-xs">
                    {t("team:membersTable.emptyDescription")}
                  </p>
                </div>
              </SettingsTableCell>
            </SettingsTableRow>
          ) : null}
        </SettingsTableBody>
      </SettingsTable>

      <AlertDialog
        open={!!memberToDelete}
        onOpenChange={(open) => !open && setMemberToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("team:membersTable.removeDialogTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("team:membersTable.removeDialogDescription", {
                name:
                  memberToDelete?.user.name || memberToDelete?.user.email || "",
              })}{" "}
              {t("team:membersTable.removeDialogAccessNote")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              render={
                <Button variant="outline" size="sm" disabled={isDeleting} />
              }
            >
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={isDeleting}
                  onClick={handleDeleteMember}
                />
              }
            >
              <TrashIcon className="mr-2 size-4" />
              {t("team:membersTable.removeMember")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!invitationToCancel}
        onOpenChange={(open) => !open && setInvitationToCancel(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("team:membersTable.cancelDialogTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("team:membersTable.cancelDialogDescription", {
                email: invitationToCancel?.email ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose
              render={
                <Button variant="outline" size="sm" disabled={isCancelling} />
              }
            >
              {t("common:actions.cancel")}
            </AlertDialogClose>
            <AlertDialogClose
              render={
                <Button
                  variant="destructive"
                  size="sm"
                  disabled={isCancelling}
                  onClick={handleCancelInvitation}
                />
              }
            >
              <TrashIcon className="mr-2 size-4" />
              {t("team:membersTable.cancelInvitation")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export default MembersTable;
