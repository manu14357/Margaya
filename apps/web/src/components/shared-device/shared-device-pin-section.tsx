import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsGroup,
  SettingsGroupMessage,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useRemoveSharedDeviceBadge,
  useRemoveSharedDevicePin,
  useSetSharedDeviceBadge,
  useSetSharedDevicePin,
} from "@/hooks/mutations/shared-device/use-shared-device-mutations";
import { useSharedDevicePin } from "@/hooks/queries/shared-device/use-shared-devices";
import { formatDateMedium } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";

const PIN_FORMAT = /^\d{6,8}$/;

/**
 * Account → Security: the personal PIN (and optional badge code) for
 * unlocking a shared device as yourself. Shown to everyone; it matters only
 * in workspaces that use shared devices.
 */
export function SharedDevicePinSection() {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useSharedDevicePin();
  const [editing, setEditing] = useState<"pin" | "badge" | null>(null);
  const [confirm, setConfirm] = useState<"pin" | "badge" | null>(null);
  const removePin = useRemoveSharedDevicePin();
  const removeBadge = useRemoveSharedDeviceBadge();

  const runRemove = async (what: "pin" | "badge") => {
    try {
      if (what === "pin") await removePin.mutateAsync();
      else await removeBadge.mutateAsync();
      toast.success(
        what === "pin"
          ? t("settings:sharedDevicePin.toast.pinRemoved")
          : t("settings:sharedDevicePin.toast.badgeRemoved"),
      );
    } catch {
      toast.error(t("settings:sharedDevicePin.toast.error"));
    }
  };

  const required = data?.requiredBy ?? [];

  return (
    <SettingsSection
      title={t("settings:sharedDevicePin.title")}
      description={t("settings:sharedDevicePin.description")}
    >
      <SettingsGroup>
        {isLoading ? (
          <div className="flex flex-col gap-2 px-4 py-3" aria-busy="true">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        ) : isError || !data ? (
          <SettingsGroupMessage tone="error">
            {t("settings:sharedDevicePin.loadError")}
          </SettingsGroupMessage>
        ) : (
          <>
            <SettingsRow
              label={t("settings:sharedDevicePin.pin")}
              badge={
                data.hasPin ? (
                  <Badge variant="success" size="sm">
                    {t("settings:sharedDevicePin.set")}
                  </Badge>
                ) : (
                  <Badge variant="outline" size="sm">
                    {t("settings:sharedDevicePin.notSet")}
                  </Badge>
                )
              }
              description={
                data.hasPin && data.updatedAt
                  ? t("settings:sharedDevicePin.updated", {
                      date: formatDateMedium(data.updatedAt),
                    })
                  : t("settings:sharedDevicePin.pinDescription")
              }
              note={
                required.length > 0 && !data.hasPin
                  ? t("settings:sharedDevicePin.requiredBy", {
                      names: required.map((ws) => ws.name).join(", "),
                    })
                  : undefined
              }
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditing(editing === "pin" ? null : "pin")}
              >
                {data.hasPin
                  ? t("settings:sharedDevicePin.change")
                  : t("settings:sharedDevicePin.setPin")}
              </Button>
              {data.hasPin ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={removePin.isPending}
                  onClick={() => setConfirm("pin")}
                >
                  {t("settings:sharedDevicePin.remove")}
                </Button>
              ) : null}
            </SettingsRow>
            {editing === "pin" ? (
              <PinForm onDone={() => setEditing(null)} />
            ) : null}
            <SettingsRow
              label={t("settings:sharedDevicePin.badge")}
              badge={
                data.hasBadge ? (
                  <Badge variant="success" size="sm">
                    {t("settings:sharedDevicePin.set")}
                  </Badge>
                ) : null
              }
              description={t("settings:sharedDevicePin.badgeDescription")}
            >
              <Button
                size="sm"
                variant="outline"
                disabled={!data.hasPin}
                onClick={() => setEditing(editing === "badge" ? null : "badge")}
              >
                {data.hasBadge
                  ? t("settings:sharedDevicePin.change")
                  : t("settings:sharedDevicePin.setBadge")}
              </Button>
              {data.hasBadge ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={removeBadge.isPending}
                  onClick={() => setConfirm("badge")}
                >
                  {t("settings:sharedDevicePin.remove")}
                </Button>
              ) : null}
            </SettingsRow>
            {editing === "badge" && data.hasPin ? (
              <BadgeForm onDone={() => setEditing(null)} />
            ) : null}
          </>
        )}
      </SettingsGroup>

      <AlertDialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (!open) setConfirm(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm === "badge"
                ? t("settings:sharedDevicePin.removeBadgeConfirm.title")
                : t("settings:sharedDevicePin.removePinConfirm.title")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm === "badge"
                ? t("settings:sharedDevicePin.removeBadgeConfirm.description")
                : t("settings:sharedDevicePin.removePinConfirm.description")}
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
                  variant="destructive"
                  onClick={() => {
                    const what = confirm;
                    setConfirm(null);
                    if (what) void runRemove(what);
                  }}
                />
              }
            >
              {t("settings:sharedDevicePin.remove")}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

function PinForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const ids = useId();
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const setPinMutation = useSetSharedDevicePin();

  const submit = async () => {
    if (!PIN_FORMAT.test(pin)) {
      setProblem(t("settings:sharedDevicePin.errors.format"));
      return;
    }
    if (pin !== again) {
      setProblem(t("settings:sharedDevicePin.errors.mismatch"));
      return;
    }
    setProblem(null);
    try {
      await setPinMutation.mutateAsync(pin);
      toast.success(t("settings:sharedDevicePin.toast.pinSaved"));
      onDone();
    } catch (error) {
      if (error instanceof HttpError && error.status === 400) {
        setProblem(t("settings:sharedDevicePin.errors.weak"));
      } else if (error instanceof HttpError && error.status === 429) {
        setProblem(t("settings:sharedDevicePin.errors.tooMany"));
      } else {
        toast.error(t("settings:sharedDevicePin.toast.error"));
      }
    }
  };

  return (
    <form
      className="flex flex-col gap-3 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-pin`}>
            {t("settings:sharedDevicePin.newPin")}
          </Label>
          <Input
            id={`${ids}-pin`}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, ""))}
            autoFocus
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-again`}>
            {t("settings:sharedDevicePin.confirmPin")}
          </Label>
          <Input
            id={`${ids}-again`}
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            maxLength={8}
            value={again}
            onChange={(event) =>
              setAgain(event.target.value.replace(/\D/g, ""))
            }
          />
        </div>
      </div>
      <p className="text-muted-foreground text-xs">
        {t("settings:sharedDevicePin.rules")}
      </p>
      {problem ? (
        <p role="alert" className="text-destructive text-xs">
          {problem}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          loading={setPinMutation.isPending}
          disabled={!pin || !again || setPinMutation.isPending}
        >
          {t("settings:sharedDevicePin.savePin")}
        </Button>
      </div>
    </form>
  );
}

function BadgeForm({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation();
  const ids = useId();
  const [code, setCode] = useState("");
  const setBadge = useSetSharedDeviceBadge();

  const submit = async () => {
    if (!code.trim()) return;
    try {
      await setBadge.mutateAsync(code);
      toast.success(t("settings:sharedDevicePin.toast.badgeSaved"));
      onDone();
    } catch {
      toast.error(t("settings:sharedDevicePin.toast.error"));
    }
  };

  return (
    <form
      className="flex flex-col gap-3 px-4 py-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-badge`}>
          {t("settings:sharedDevicePin.badgeCode")}
        </Label>
        <Input
          id={`${ids}-badge`}
          type="password"
          autoComplete="off"
          maxLength={128}
          value={code}
          onChange={(event) => setCode(event.target.value)}
          autoFocus
        />
        <p className="text-muted-foreground text-xs">
          {t("settings:sharedDevicePin.badgeHint")}
        </p>
      </div>
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          {t("common:actions.cancel")}
        </Button>
        <Button
          type="submit"
          size="sm"
          loading={setBadge.isPending}
          disabled={!code.trim() || setBadge.isPending}
        >
          {t("settings:sharedDevicePin.saveBadge")}
        </Button>
      </div>
    </form>
  );
}
