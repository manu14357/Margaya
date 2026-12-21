import { Globe } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  SettingsEmptyState,
  SettingsGroup,
  SettingsGroupMessage,
  SettingsReadOnlyNotice,
  SettingsRow,
  SettingsSection,
} from "@/components/settings-layout";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import type { WorkspaceDomain } from "@/fetchers/workspace-security/workspace-security";
import {
  useAddDomain,
  useRemoveDomain,
  useUpdateDomain,
  useUpdateIdleLock,
  useVerifyDomain,
} from "@/hooks/mutations/workspace-security/use-workspace-security-mutations";
import {
  useWorkspaceDomains,
  useWorkspaceSecurity,
} from "@/hooks/queries/workspace-security/use-workspace-security";
import { formatRelativeTime } from "@/lib/format";
import { HttpError } from "@/lib/http-error";
import { toast } from "@/lib/toast";
import { CopyField } from "./copy-field";

// Settings → Sign-in security: the idle lock, and email domains a workspace
// proves with a DNS record before people from them can join on their own.

export const IDLE_LOCK_CHOICES = [5, 10, 15, 30, 60, 120, 240, 480] as const;
const OFF = "off";

function statusOf(error: unknown) {
  return error instanceof HttpError ? error.status : 0;
}

export function SignInSecuritySettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      {canManage ? null : (
        <SettingsReadOnlyNotice>
          {t("settings:signInSecurity.readOnly")}
        </SettingsReadOnlyNotice>
      )}
      <div data-tip="security.idleLock">
        <IdleLockSection workspaceId={workspaceId} canManage={canManage} />
      </div>
      {canManage ? (
        <div data-tip="security.domains">
          <EmailDomainsSection workspaceId={workspaceId} />
        </div>
      ) : null}
    </>
  );
}

function IdleLockSection({
  workspaceId,
  canManage,
}: {
  workspaceId: string;
  canManage: boolean;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  const { data, isLoading, isError } = useWorkspaceSecurity(workspaceId);
  const update = useUpdateIdleLock(workspaceId);
  const minutesLabel = (minutes: number) =>
    minutes < 60
      ? t("settings:signInSecurity.idleLock.minutes", { count: minutes })
      : t("settings:signInSecurity.idleLock.hours", { count: minutes / 60 });
  const value =
    data?.idleLockMinutes == null ? OFF : String(data.idleLockMinutes);

  const change = async (next: string) => {
    try {
      await update.mutateAsync(next === OFF ? null : Number(next));
      toast.success(t("settings:signInSecurity.idleLock.saved"));
    } catch {
      toast.error(t("settings:signInSecurity.error"));
    }
  };

  return (
    <SettingsSection
      title={t("settings:signInSecurity.idleLock.title")}
      description={t("settings:signInSecurity.idleLock.description")}
    >
      <SettingsGroup>
        {isLoading ? (
          <div className="p-4" aria-busy="true">
            <Skeleton className="h-8 w-full" />
          </div>
        ) : isError || !data ? (
          <SettingsGroupMessage tone="error">
            {t("settings:signInSecurity.loadError")}
          </SettingsGroupMessage>
        ) : (
          <SettingsRow
            label={t("settings:signInSecurity.idleLock.label")}
            htmlFor={selectId}
            description={t("settings:signInSecurity.idleLock.hint")}
          >
            <Select
              value={value}
              onValueChange={(next) => {
                if (typeof next === "string" && next !== value) {
                  void change(next);
                }
              }}
              disabled={!canManage || update.isPending}
            >
              <SelectTrigger id={selectId} className="w-full sm:w-44">
                <SelectValue>
                  {value === OFF
                    ? t("settings:signInSecurity.idleLock.off")
                    : minutesLabel(Number(value))}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={OFF}>
                  {t("settings:signInSecurity.idleLock.off")}
                </SelectItem>
                {IDLE_LOCK_CHOICES.map((minutes) => (
                  <SelectItem key={minutes} value={String(minutes)}>
                    {minutesLabel(minutes)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>
        )}
      </SettingsGroup>
    </SettingsSection>
  );
}

function EmailDomainsSection({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const { data, isLoading, isError } = useWorkspaceDomains(workspaceId);
  const addDomain = useAddDomain(workspaceId);
  const removeDomain = useRemoveDomain(workspaceId);
  const [adding, setAdding] = useState(false);
  const [domain, setDomain] = useState("");
  const [removing, setRemoving] = useState<WorkspaceDomain | null>(null);
  const inputId = useId();

  const add = async () => {
    try {
      await addDomain.mutateAsync(domain);
      toast.success(t("settings:signInSecurity.domains.added"));
      setAdding(false);
      setDomain("");
    } catch (error) {
      const status = statusOf(error);
      toast.error(
        status === 409
          ? t("settings:signInSecurity.domains.alreadyAdded")
          : status === 400
            ? t("settings:signInSecurity.domains.invalid")
            : status === 422
              ? t("settings:signInSecurity.domains.limit")
              : status === 429
                ? t("settings:signInSecurity.tooMany")
                : t("settings:signInSecurity.error"),
      );
    }
  };

  const remove = async (row: WorkspaceDomain) => {
    try {
      await removeDomain.mutateAsync(row.id);
      toast.success(t("settings:signInSecurity.domains.removed"));
      setRemoving(null);
    } catch {
      toast.error(t("settings:signInSecurity.error"));
    }
  };

  const addButton = (
    <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
      {t("settings:signInSecurity.domains.add")}
    </Button>
  );

  return (
    <SettingsSection
      title={t("settings:signInSecurity.domains.title")}
      description={t("settings:signInSecurity.domains.description")}
      actions={data && data.length > 0 ? addButton : undefined}
    >
      {isLoading ? (
        <SettingsGroup>
          <div className="space-y-2 p-4" aria-busy="true">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </SettingsGroup>
      ) : isError || !data ? (
        <SettingsGroup>
          <SettingsGroupMessage tone="error">
            {t("settings:signInSecurity.loadError")}
          </SettingsGroupMessage>
        </SettingsGroup>
      ) : data.length === 0 ? (
        <SettingsEmptyState
          icon={<Globe />}
          title={t("settings:signInSecurity.domains.emptyTitle")}
          description={t("settings:signInSecurity.domains.emptyDescription")}
          action={addButton}
        />
      ) : (
        <SettingsGroup>
          {data.map((row) => (
            <DomainRow
              key={row.id}
              workspaceId={workspaceId}
              row={row}
              onRemove={() => setRemoving(row)}
            />
          ))}
        </SettingsGroup>
      )}

      <Dialog
        open={adding}
        onOpenChange={(open) => {
          if (!open) {
            setAdding(false);
            setDomain("");
          }
        }}
      >
        <DialogContent>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void add();
            }}
          >
            <DialogHeader>
              <DialogTitle>
                {t("settings:signInSecurity.domains.addTitle")}
              </DialogTitle>
              <DialogDescription>
                {t("settings:signInSecurity.domains.addDescription")}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel>
              <div className="space-y-2">
                <Label htmlFor={inputId}>
                  {t("settings:signInSecurity.domains.domain")}
                </Label>
                <Input
                  id={inputId}
                  value={domain}
                  maxLength={253}
                  autoComplete="off"
                  placeholder={t(
                    "settings:signInSecurity.domains.domainPlaceholder",
                  )}
                  onChange={(event) => setDomain(event.target.value)}
                />
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setAdding(false)}
              >
                {t("settings:signInSecurity.cancel")}
              </Button>
              <Button
                type="submit"
                loading={addDomain.isPending}
                disabled={domain.trim().length < 3}
              >
                {t("settings:signInSecurity.domains.add")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={removing !== null}
        onOpenChange={(open) =>
          !open && !removeDomain.isPending && setRemoving(null)
        }
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("settings:signInSecurity.domains.removeTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings:signInSecurity.domains.removeDescription", {
                domain: removing?.domain ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              variant="outline"
              disabled={removeDomain.isPending}
              onClick={() => setRemoving(null)}
            >
              {t("settings:signInSecurity.cancel")}
            </Button>
            <Button
              variant="destructive"
              loading={removeDomain.isPending}
              onClick={() => removing && void remove(removing)}
            >
              {t("settings:signInSecurity.domains.remove")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsSection>
  );
}

function DomainRow({
  workspaceId,
  row,
  onRemove,
}: {
  workspaceId: string;
  row: WorkspaceDomain;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const verify = useVerifyDomain(workspaceId);
  const update = useUpdateDomain(workspaceId);
  const roleId = useId();
  const verified = row.status === "verified";

  const check = async () => {
    try {
      const result = await verify.mutateAsync(row.id);
      const checked = result as WorkspaceDomain;
      if (checked.status === "verified" && !checked.lastCheckError) {
        toast.success(t("settings:signInSecurity.domains.verified"));
      } else {
        toast.error(t("settings:signInSecurity.domains.notYet"));
      }
    } catch (error) {
      const status = statusOf(error);
      toast.error(
        status === 409
          ? t("settings:signInSecurity.domains.takenElsewhere")
          : status === 429
            ? t("settings:signInSecurity.tooMany")
            : t("settings:signInSecurity.error"),
      );
    }
  };

  const save = async (input: {
    autoJoin?: boolean;
    joinRole?: "member" | "viewer";
  }) => {
    try {
      await update.mutateAsync({ domainId: row.id, ...input });
      toast.success(t("settings:signInSecurity.domains.saved"));
    } catch {
      toast.error(t("settings:signInSecurity.error"));
    }
  };

  const checkError = row.lastCheckError
    ? {
        NOT_FOUND: t("settings:signInSecurity.domains.errors.notFound"),
        MISMATCH: t("settings:signInSecurity.domains.errors.mismatch"),
        DNS_ERROR: t("settings:signInSecurity.domains.errors.dnsError"),
      }[row.lastCheckError]
    : null;

  // Also for a verified domain whose record went missing since: the server
  // turns joining off after a few days without it.
  const needsRecord =
    !verified ||
    row.lastCheckError === "NOT_FOUND" ||
    row.lastCheckError === "MISMATCH";

  return (
    <div className="space-y-3 px-4 py-3" data-slot="settings-row">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-all font-medium text-sm">{row.domain}</span>
        <Badge variant={verified ? "success" : "warning"} size="sm">
          {verified
            ? t("settings:signInSecurity.domains.statusVerified")
            : t("settings:signInSecurity.domains.statusPending")}
        </Badge>
        {row.singleSignOn ? (
          <Badge variant="secondary" size="sm">
            {t("settings:signInSecurity.domains.singleSignOn")}
          </Badge>
        ) : null}
        <div className="ms-auto flex flex-wrap items-center gap-2">
          {needsRecord ? (
            <Button
              size="sm"
              variant="outline"
              loading={verify.isPending}
              onClick={() => void check()}
            >
              {t("settings:signInSecurity.domains.check")}
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            aria-label={t("settings:signInSecurity.domains.removeAria", {
              domain: row.domain,
            })}
            onClick={onRemove}
          >
            {t("settings:signInSecurity.domains.remove")}
          </Button>
        </div>
      </div>

      {verified ? (
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
          <div className="flex min-w-0 items-start gap-3">
            <Switch
              checked={row.autoJoin}
              disabled={update.isPending}
              aria-label={t("settings:signInSecurity.domains.autoJoin")}
              onCheckedChange={(checked) => void save({ autoJoin: checked })}
            />
            <div className="min-w-0 space-y-0.5">
              <p className="font-medium text-sm">
                {t("settings:signInSecurity.domains.autoJoin")}
              </p>
              <p className="text-muted-foreground text-xs">
                {t("settings:signInSecurity.domains.autoJoinHint", {
                  domain: row.domain,
                })}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Label htmlFor={roleId} className="text-muted-foreground text-xs">
              {t("settings:signInSecurity.domains.joinAs")}
            </Label>
            <Select
              value={row.joinRole}
              onValueChange={(next) => {
                if (next === "member" || next === "viewer") {
                  if (next !== row.joinRole) void save({ joinRole: next });
                }
              }}
              disabled={update.isPending}
            >
              <SelectTrigger id={roleId} size="sm" className="w-32">
                <SelectValue>
                  {row.joinRole === "viewer"
                    ? t("team:roles.viewer")
                    : t("team:roles.member")}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">{t("team:roles.member")}</SelectItem>
                <SelectItem value="viewer">{t("team:roles.viewer")}</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
      {needsRecord ? (
        <div className="space-y-2">
          <p className="text-muted-foreground text-xs">
            {t("settings:signInSecurity.domains.instructions")}
          </p>
          <div className="grid gap-2 md:grid-cols-2">
            <CopyField
              label={t("settings:signInSecurity.domains.recordName")}
              value={row.recordName}
            />
            <CopyField
              label={t("settings:signInSecurity.domains.recordValue")}
              value={row.recordValue}
            />
          </div>
          {checkError ? (
            <p className="text-destructive text-xs" role="status">
              {checkError}
              {row.lastCheckedAt
                ? ` · ${t("settings:signInSecurity.domains.checkedAt", {
                    date: formatRelativeTime(row.lastCheckedAt),
                  })}`
                : null}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
