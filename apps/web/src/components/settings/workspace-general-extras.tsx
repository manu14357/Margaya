import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { CompanyProfileSettings } from "@/components/company-profile/company-profile-settings";
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useSaveCompanyProfile } from "@/hooks/mutations/company-profile/use-save-company-profile";
import { useCompanyProfile } from "@/hooks/queries/company-profile/use-company-profile";
import { toast } from "@/lib/toast";

type PaperChoice = "auto" | "a4" | "letter";

/**
 * Settings → General, below the workspace's own details: the company block
 * every PDF prints (quotes, orders, invoices, purchase orders, reports) and
 * the paper they print on. This is the one place for both; a module's own
 * settings link here instead of repeating them.
 */
export function WorkspaceGeneralExtras({
  workspaceId,
  canEdit,
}: {
  workspaceId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <CompanyProfileSettings workspaceId={workspaceId} />
      <SettingsSection
        title={t("settings:hub.documents.title")}
        description={t("settings:hub.documents.description")}
      >
        <SettingsGroup>
          <PaperSizeRow workspaceId={workspaceId} canEdit={canEdit} />
        </SettingsGroup>
      </SettingsSection>
    </>
  );
}

function PaperSizeRow({
  workspaceId,
  canEdit,
}: {
  workspaceId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const profile = useCompanyProfile(workspaceId);
  const save = useSaveCompanyProfile(workspaceId);
  const data = profile.data;
  const value: PaperChoice = data?.paperSize ?? "auto";
  const paperName = (paper: "a4" | "letter") =>
    paper === "a4"
      ? t("settings:hub.documents.paperA4")
      : t("settings:hub.documents.paperLetter");
  const autoLabel = data?.paperSizeAuto
    ? t("settings:hub.documents.paperAutoIs", {
        paper: paperName(data.paperSizeAuto),
      })
    : t("settings:hub.documents.paperAutoReader");
  const label = (choice: PaperChoice) =>
    choice === "auto" ? autoLabel : paperName(choice);

  const change = (next: PaperChoice) => {
    if (next === value) return;
    save.mutate(
      { paperSize: next === "auto" ? null : next },
      {
        onSuccess: () => toast.success(t("settings:hub.documents.paperSaved")),
        onError: () => toast.error(t("settings:hub.documents.paperSaveError")),
      },
    );
  };

  return (
    <SettingsRow
      label={t("settings:hub.documents.paper")}
      description={t("settings:hub.documents.paperDescription")}
    >
      <Select
        value={value}
        onValueChange={(next) => {
          if (next === "auto" || next === "a4" || next === "letter") {
            change(next);
          }
        }}
        disabled={!canEdit || !data || save.isPending}
      >
        <SelectTrigger
          size="sm"
          className="w-full sm:w-64"
          aria-label={t("settings:hub.documents.paper")}
        >
          <SelectValue>{data ? label(value) : null}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {(["auto", "a4", "letter"] as const).map((choice) => (
            <SelectItem key={choice} value={choice}>
              {label(choice)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}

/**
 * Where a module's settings used to repeat the company block: one line that
 * leads to the block in Settings → General.
 */
export function CompanyDetailsLink() {
  const { t } = useTranslation();
  return (
    <SettingsSection
      title={t("companyProfile:title")}
      description={t("settings:hub.documents.companyElsewhere")}
    >
      <div>
        <Button
          variant="outline"
          size="sm"
          render={<Link to="/dashboard/settings/workspace/general" />}
        >
          {t("settings:hub.documents.openGeneral")}
          <ArrowRight aria-hidden />
        </Button>
      </div>
    </SettingsSection>
  );
}
