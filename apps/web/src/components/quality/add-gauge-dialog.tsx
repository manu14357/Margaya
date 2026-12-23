import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import ProjectMemberPicker from "@/components/project/project-member-picker";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useMakeGauge } from "@/hooks/mutations/quality/use-quality-mutations";
import { useAssets } from "@/hooks/queries/asset-register/use-assets";
import { toast } from "@/lib/toast";
import { type GaugeRole, useQualityLabels } from "./quality-labels";
import { errorText } from "./quality-states";

const ASSET_LIMIT = 500;
const DEFAULT_INTERVAL = "365";
const MAX_INTERVAL = 3650;

/** Picks an asset of the register and makes it a gauge. */
export function AddGaugeDialog({
  workspaceId,
  open,
  onOpenChange,
  onAdded,
}: {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onAdded: (registerItemId: string) => void;
}) {
  const { t } = useTranslation();
  const labels = useQualityLabels();
  const ids = {
    asset: useId(),
    interval: useId(),
    role: useId(),
    owner: useId(),
  };
  const make = useMakeGauge(workspaceId);
  const assets = useAssets(
    workspaceId,
    { kind: "asset", limit: ASSET_LIMIT },
    open,
  );
  const [assetId, setAssetId] = useState("");
  const [interval, setIntervalDays] = useState(DEFAULT_INTERVAL);
  const [role, setRole] = useState<GaugeRole>("working");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const items = (assets.data?.items ?? []).filter(
    (item) => item.status !== "retired",
  );
  const chosen = items.find((item) => item.id === assetId);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!assetId) return;
    const days = Number(interval);
    if (!Number.isInteger(days) || days < 1 || days > MAX_INTERVAL) {
      toast.error(t("quality:gauge.intervalInvalid"));
      return;
    }
    try {
      await make.mutateAsync({
        registerItemId: assetId,
        calibrationIntervalDays: days,
        gaugeRole: role,
        ownerId,
      });
      toast.success(t("quality:toast.gaugeCreated"));
      onOpenChange(false);
      onAdded(assetId);
      setAssetId("");
      setIntervalDays(DEFAULT_INTERVAL);
      setRole("working");
      setOwnerId(null);
    } catch (caught) {
      toast.error(errorText(caught, t("quality:toast.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("quality:gauges.addTitle")}</DialogTitle>
            <DialogDescription>
              {t("quality:gauges.addDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={ids.asset}>{t("quality:gauges.asset")}</Label>
              {assets.isSuccess && items.length === 0 && (
                <p className="text-muted-foreground text-sm">
                  {t("quality:gauges.noAssets")}{" "}
                  <Link
                    to="/dashboard/workspace/$workspaceId/assets"
                    params={{ workspaceId }}
                    className="text-primary underline-offset-4 hover:underline"
                  >
                    {t("quality:gauges.openAssets")}
                  </Link>
                </p>
              )}
              <Select
                disabled={assets.isSuccess && items.length === 0}
                value={assetId}
                onValueChange={(value) => setAssetId(String(value ?? ""))}
              >
                <SelectTrigger id={ids.asset} className="w-full">
                  <SelectValue>
                    {chosen
                      ? `${chosen.code} · ${chosen.name}`
                      : t("quality:gauges.assetPlaceholder")}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {items.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.code} · {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor={ids.interval}>
                  {t("quality:gauges.intervalDays")}
                </Label>
                <Input
                  id={ids.interval}
                  inputMode="numeric"
                  value={interval}
                  onChange={(event) => setIntervalDays(event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.role}>{t("quality:gauge.role")}</Label>
                <Select
                  value={role}
                  onValueChange={(value) =>
                    value && setRole(value as GaugeRole)
                  }
                >
                  <SelectTrigger id={ids.role} className="w-full">
                    <SelectValue>{labels.gaugeRole[role]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {(["working", "master"] as const).map((value) => (
                      <SelectItem key={value} value={value}>
                        {labels.gaugeRole[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.owner}>{t("quality:gauge.ownerLabel")}</Label>
              <div className="[&_button]:w-full">
                <ProjectMemberPicker
                  id={ids.owner}
                  workspaceId={workspaceId}
                  value={ownerId}
                  onChange={setOwnerId}
                  label={t("quality:gauge.ownerLabel")}
                  noneLabel={t("quality:gauge.noOwner")}
                />
              </div>
              <p className="text-muted-foreground text-xs">
                {t("quality:gauges.ownerHint")}
              </p>
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={make.isPending} disabled={!assetId}>
              {t("quality:gauge.make")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
