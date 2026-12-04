import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { LabelSheetDialog } from "@/components/qr/label-sheet-dialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useCreateAssetReportLinks } from "@/hooks/mutations/asset-register/use-asset-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { assetLabels, reportLabels } from "@/lib/asset-register/labels";
import { HttpError } from "@/lib/http-error";
import type { QrLabel } from "@/lib/qr/targets";
import { toast } from "@/lib/toast";

type LabelAsset = { id: string; name: string; code: string };

/**
 * Label sheets for chosen assets: codes that open each asset's page (for
 * signed-in people), or "report a problem" codes that open a project's
 * request form with the asset locked in.
 */
export function AssetLabelsDialog({
  workspaceId,
  assets,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  assets: LabelAsset[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const ids = { kind: useId(), project: useId() };
  const { data: projects } = useGetProjects({ workspaceId });
  const reportLinks = useCreateAssetReportLinks();
  const [kind, setKind] = useState<"page" | "report">("page");
  const [projectId, setProjectId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [labels, setLabels] = useState<QrLabel[] | null>(null);

  const next = async () => {
    setError(null);
    if (kind === "page") {
      setLabels(assetLabels(workspaceId, assets));
      return;
    }
    try {
      const result = await reportLinks.mutateAsync({
        projectId,
        assetIds: assets.map((asset) => asset.id),
      });
      if (!result.formEnabled) toast.warning(t("assets:labels.formOff"));
      setLabels(reportLabels(assets, result.links));
    } catch (caught) {
      setError(
        caught instanceof HttpError && caught.message
          ? caught.message
          : t("assets:labels.failed"),
      );
    }
  };

  return (
    <>
      <Dialog
        open={open && labels === null}
        onOpenChange={(value) => {
          if (!value) onOpenChange(false);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("assets:labels.title")}</DialogTitle>
            <DialogDescription>
              {t("assets:labels.description", { count: assets.length })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <RadioGroup
              aria-labelledby={ids.kind}
              value={kind}
              onValueChange={(value) =>
                setKind(value === "report" ? "report" : "page")
              }
            >
              <span id={ids.kind} className="sr-only">
                {t("assets:labels.kind")}
              </span>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside */}
              <label className="flex items-start gap-2 text-sm">
                <RadioGroupItem value="page" />
                <span>
                  <span className="font-medium">{t("assets:labels.page")}</span>
                  <span className="block text-muted-foreground text-xs">
                    {t("assets:labels.pageHint")}
                  </span>
                </span>
              </label>
              {/* biome-ignore lint/a11y/noLabelWithoutControl: the radio is inside */}
              <label className="flex items-start gap-2 text-sm">
                <RadioGroupItem value="report" />
                <span>
                  <span className="font-medium">
                    {t("assets:labels.report")}
                  </span>
                  <span className="block text-muted-foreground text-xs">
                    {t("assets:labels.reportHint")}
                  </span>
                </span>
              </label>
            </RadioGroup>
            {kind === "report" && (
              <div className="space-y-1.5">
                <Label htmlFor={ids.project}>
                  {t("assets:labels.project")}
                </Label>
                <Select
                  value={projectId}
                  onValueChange={(value) => setProjectId(String(value ?? ""))}
                >
                  <SelectTrigger id={ids.project} className="w-full">
                    <SelectValue>
                      {projects?.find((project) => project.id === projectId)
                        ?.name ?? t("assets:labels.chooseProject")}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {projects?.map((project) => (
                      <SelectItem key={project.id} value={project.id}>
                        {project.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-muted-foreground text-xs">
                  {t("assets:labels.projectHint")}
                </p>
              </div>
            )}
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              {t("common:actions.cancel")}
            </Button>
            <Button
              disabled={
                assets.length === 0 || (kind === "report" && !projectId)
              }
              loading={reportLinks.isPending}
              onClick={() => void next()}
            >
              {t("assets:labels.next")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <LabelSheetDialog
        labels={labels ?? []}
        open={open && labels !== null}
        onOpenChange={(value) => {
          if (!value) {
            setLabels(null);
            onOpenChange(false);
          }
        }}
      />
    </>
  );
}
