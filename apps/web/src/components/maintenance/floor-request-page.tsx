import { Link } from "@tanstack/react-router";
import { CheckCircle2, CircleAlert, CircleCheck } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import WorkspaceLayout from "@/components/common/workspace-layout";
import PageTitle from "@/components/page-title";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { AppGate } from "@/components/workspace-apps/app-gate";
import type { MaintenanceOrder } from "@/fetchers/maintenance/maintenance";
import { useCreateFloorRequest } from "@/hooks/mutations/maintenance/use-maintenance-mutations";
import { useMaintenanceSettings } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { EmptyState, errorText, LoadError } from "./maintenance-common";
import {
  AssetOptions,
  FailureModeOptions,
  WorkCenterOptions,
} from "./maintenance-pickers";

export default function FloorRequestPage({
  workspaceId,
  workCenterId,
}: {
  workspaceId: string;
  /** Prefill, for example from a QR code at the machine. */
  workCenterId?: string;
}) {
  return (
    <AppGate workspaceId={workspaceId} appKey="maintenance">
      <FloorRequest
        workspaceId={workspaceId}
        initialWorkCenterId={workCenterId ?? null}
      />
    </AppGate>
  );
}

/** Report a problem from the floor in a few taps: what, where, is it down. */
function FloorRequest({
  workspaceId,
  initialWorkCenterId,
}: {
  workspaceId: string;
  initialWorkCenterId: string | null;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const {
    canCreateMaintenance,
    canDeleteMaintenance,
    canReadWorkCenters,
    canReadAssets,
    isCheckingPermissions,
  } = useWorkspacePermission();
  const settings = useMaintenanceSettings(workspaceId);
  const send = useCreateFloorRequest(workspaceId);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [workCenterId, setWorkCenterId] = useState<string | null>(
    initialWorkCenterId,
  );
  const [assetId, setAssetId] = useState<string | null>(null);
  const [failureModeId, setFailureModeId] = useState<string | null>(null);
  const [down, setDown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<MaintenanceOrder | null>(null);

  const back = (
    <TopBarBack
      label={t("maintenance:title")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/maintenance"
          params={{ workspaceId }}
        />
      }
    />
  );

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (down && !workCenterId && !assetId) {
      setError(t("maintenance:orderForm.downNeedsTarget"));
      return;
    }
    try {
      const order = await send.mutateAsync({
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
        workCenterId,
        assetId,
        suspectedFailureModeId: failureModeId,
        impact: down ? "down" : "impact",
      });
      setSent(order);
    } catch (caught) {
      setError(errorText(caught, t("maintenance:request.error")));
    }
  };

  const reset = () => {
    setTitle("");
    setDescription("");
    setAssetId(null);
    setFailureModeId(null);
    setDown(false);
    setSent(null);
  };

  let body: React.ReactNode;
  if (isCheckingPermissions || settings.isPending) {
    body = <Skeleton className="h-64 w-full" />;
  } else if (!canCreateMaintenance()) {
    body = (
      <EmptyState
        title={t("maintenance:request.noAccessTitle")}
        description={t("maintenance:request.noAccessDescription")}
      />
    );
  } else if (settings.isError) {
    body = <LoadError onRetry={() => void settings.refetch()} />;
  } else if (!settings.data.requestProjectId) {
    body = (
      <EmptyState
        title={t("maintenance:request.offTitle")}
        description={t("maintenance:request.offDescription")}
        action={
          // The same people the settings tab is for.
          canDeleteMaintenance() ? (
            <Button
              variant="outline"
              render={
                <Link
                  to="/dashboard/workspace/$workspaceId/maintenance"
                  params={{ workspaceId }}
                  search={{ tab: "settings" }}
                />
              }
            >
              {t("maintenance:request.offAction")}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (sent) {
    body = (
      <div
        className="flex flex-col items-center gap-3 py-8 text-center"
        role="status"
      >
        <CheckCircle2
          aria-hidden
          className="size-10 text-[var(--status-completed)]"
        />
        <p className="font-semibold text-lg">
          {t("maintenance:request.sentTitle", { number: sent.number })}
        </p>
        <p className="text-muted-foreground text-sm">
          {sent.impact === "down"
            ? t("maintenance:request.sentDown")
            : t("maintenance:request.sentDescription")}
        </p>
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:justify-center">
          <Button size="lg" variant="outline" onClick={reset}>
            {t("maintenance:request.another")}
          </Button>
          <Button
            size="lg"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/maintenance/orders/$orderId"
                params={{ workspaceId, orderId: sent.id }}
              />
            }
          >
            {t("maintenance:request.view")}
          </Button>
        </div>
      </div>
    );
  } else {
    body = (
      <form onSubmit={submit} className="space-y-5" noValidate={false}>
        <div className="space-y-1.5">
          <Label htmlFor={id("title")} className="text-sm">
            {t("maintenance:request.what")}
          </Label>
          <Input
            id={id("title")}
            size="lg"
            required
            maxLength={500}
            value={title}
            autoComplete="off"
            placeholder={t("maintenance:orderForm.whatPlaceholder")}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        {canReadWorkCenters() && (
          <div className="space-y-1.5">
            <Label htmlFor={id("wc")} className="text-sm">
              {t("maintenance:request.where")}
            </Label>
            <WorkCenterOptions
              id={id("wc")}
              size="lg"
              workspaceId={workspaceId}
              value={workCenterId}
              onChange={setWorkCenterId}
              onPick={(center) => {
                if (canReadAssets() && !assetId && center?.asset) {
                  setAssetId(center.asset.id);
                }
              }}
            />
          </div>
        )}
        <fieldset className="space-y-2">
          <legend className="mb-2 font-medium text-sm">
            {t("maintenance:request.isDown")}
          </legend>
          <div className="grid grid-cols-2 gap-2">
            <DownChoice
              name={id("down")}
              checked={down}
              tone="down"
              icon={<CircleAlert aria-hidden />}
              label={t("maintenance:request.downYes")}
              onSelect={() => setDown(true)}
            />
            <DownChoice
              name={id("down")}
              checked={!down}
              tone="running"
              icon={<CircleCheck aria-hidden />}
              label={t("maintenance:request.downNo")}
              onSelect={() => setDown(false)}
            />
          </div>
        </fieldset>
        <div className="space-y-4 border-border/70 border-t pt-4">
          <p className="font-medium text-muted-foreground text-xs">
            {t("maintenance:request.optional")}
          </p>
          {canReadAssets() && (
            <div className="space-y-1.5">
              <Label htmlFor={id("asset")}>
                {t("maintenance:orderForm.asset")}
              </Label>
              <AssetOptions
                id={id("asset")}
                size="lg"
                workspaceId={workspaceId}
                value={assetId}
                onChange={setAssetId}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor={id("fm")}>
              {t("maintenance:orderForm.suspectedFailureMode")}
            </Label>
            <FailureModeOptions
              id={id("fm")}
              size="lg"
              workspaceId={workspaceId}
              value={failureModeId}
              onChange={setFailureModeId}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={id("details")}>
              {t("maintenance:orderForm.details")}
            </Label>
            <Textarea
              id={id("details")}
              maxLength={4000}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="text-destructive-foreground text-sm">
            {error}
          </p>
        )}
        {/* On phones the button stays in reach above the tab bar. */}
        <div className="sticky bottom-0 -mx-4 border-border/70 border-t bg-background/95 px-4 py-3 backdrop-blur-sm supports-backdrop-filter:bg-background/80 sm:static sm:mx-0 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
          <Button
            type="submit"
            size="xl"
            className="w-full"
            variant={down ? "destructive" : "default"}
            loading={send.isPending}
          >
            {t("maintenance:request.send")}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <>
      <PageTitle title={t("maintenance:request.title")} />
      <WorkspaceLayout title={t("maintenance:request.title")} back={back}>
        <div className="mx-auto w-full max-w-lg p-4 sm:py-6">
          {!sent &&
            settings.data?.requestProjectId &&
            canCreateMaintenance() && (
              <p className="mb-4 text-muted-foreground text-sm">
                {t("maintenance:request.intro")}
              </p>
            )}
          {body}
        </div>
      </WorkspaceLayout>
    </>
  );
}

/** One answer to "Has it stopped?": a large radio card, its state in words. */
function DownChoice({
  name,
  checked,
  tone,
  icon,
  label,
  onSelect,
}: {
  name: string;
  checked: boolean;
  tone: "down" | "running";
  icon: React.ReactNode;
  label: string;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn(
        "flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-lg border px-3 py-2 text-center font-medium text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-1 has-focus-visible:ring-offset-background [&_svg]:size-5 [&_svg]:shrink-0",
        !checked &&
          "border-input bg-background text-muted-foreground hover:bg-accent/50",
        checked &&
          tone === "down" &&
          "border-destructive bg-destructive/8 text-destructive-foreground ring-1 ring-destructive/40 dark:bg-destructive/16",
        checked &&
          tone === "running" &&
          "border-primary bg-accent text-accent-foreground ring-1 ring-primary/40",
      )}
    >
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onSelect}
        className="sr-only"
      />
      {icon}
      {label}
    </label>
  );
}
