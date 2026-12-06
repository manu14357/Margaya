import { useTranslation } from "react-i18next";
import { SettingsRow } from "@/components/settings-layout";
import { Switch } from "@/components/ui/switch";
import useUpdateWorkspaceSettings from "@/hooks/mutations/workspace/use-update-workspace-settings";
import useWorkspaceSettings from "@/hooks/queries/workspace/use-workspace-settings";
import { toast } from "@/lib/toast";

/**
 * Who sees other members' email addresses: everyone in the workspace (the
 * default), or only the people who manage members. The API leaves the
 * addresses out for everyone else.
 */
export default function WorkspaceMemberEmailsSetting({
  workspaceId,
  canEdit,
}: {
  workspaceId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const { data } = useWorkspaceSettings(workspaceId);
  const { mutate, isPending } = useUpdateWorkspaceSettings();

  const change = (adminsOnly: boolean) =>
    mutate(
      {
        workspaceId,
        memberEmailVisibility: adminsOnly ? "admins" : "everyone",
      },
      {
        onSuccess: () =>
          toast.success(
            adminsOnly
              ? t("settings:workspaceMemberEmails.toastAdmins")
              : t("settings:workspaceMemberEmails.toastEveryone"),
          ),
        onError: (error) =>
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : t("settings:workspaceMemberEmails.toastError"),
          ),
      },
    );

  return (
    <SettingsRow
      label={t("settings:workspaceMemberEmails.label")}
      htmlFor="workspace-member-emails"
      description={t("settings:workspaceMemberEmails.description")}
    >
      <Switch
        id="workspace-member-emails"
        checked={data?.memberEmailVisibility === "admins"}
        disabled={!canEdit || isPending || !data}
        onCheckedChange={(checked) => change(checked)}
      />
    </SettingsRow>
  );
}
