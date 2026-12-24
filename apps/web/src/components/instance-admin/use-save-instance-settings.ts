import { useTranslation } from "react-i18next";
import { useUpdateInstanceSettings } from "@/hooks/mutations/instance-admin/use-instance-admin-mutations";
import { toast } from "@/lib/toast";
import type { InstanceSettingsPatch } from "@/types/instance-admin";

/**
 * The reason alone when one setting was saved: its field is right there, and
 * the setting's key ("smtp.port") means nothing on the page.
 */
export function refusalText(message: string, settings: number): string {
  const reason = /^Invalid value for \S+: (.+)$/s.exec(message)?.[1];
  if (!reason || settings > 1) return message;
  return reason.charAt(0).toUpperCase() + reason.slice(1);
}

/**
 * Saves a settings patch with the standard toasts. Server messages (locks,
 * the lockout guard, validation) are shown as they come. Resolves to whether
 * the save succeeded.
 */
export function useSaveInstanceSettings() {
  const { t } = useTranslation();
  const mutation = useUpdateInstanceSettings();

  const save = async (
    values: InstanceSettingsPatch,
    successMessage?: string,
  ): Promise<boolean> => {
    if (Object.keys(values).length === 0) return true;
    try {
      await mutation.mutateAsync(values);
      toast.success(successMessage ?? t("instanceAdmin:saved"));
      return true;
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? refusalText(error.message, Object.keys(values).length)
          : t("instanceAdmin:saveError"),
      );
      return false;
    }
  };

  return { save, isPending: mutation.isPending };
}
